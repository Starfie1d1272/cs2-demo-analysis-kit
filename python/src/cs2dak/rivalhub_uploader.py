"""RivalHub Demo Uploader: native files, ephemeral export, HTTP and OS credentials."""

from __future__ import annotations

import base64
import hashlib
import http.client
import json
import logging
import os
import re
import shutil
import stat
import sys
import tempfile
import threading
import urllib.parse
import uuid
import webbrowser
import zipfile
import zlib
from pathlib import Path

import urllib3

from cs2dak.credentials import (
    _macos_credential_delete,
    _macos_credential_get,
    _macos_credential_set,
    _windows_credential_delete,
    _windows_credential_get,
    _windows_credential_set,
)
from cs2dak.cs2df_runner import export_dem_to_zip
from cs2dak.diagnostics import (
    export_logs as export_safe_logs,
)
from cs2dak.diagnostics import (
    log_failure,
    safe_metadata,
    sanitize_text,
)
from cs2dak.uploader_transport import UploaderTransport
from cs2dak.uploader_update import (
    OFFICIAL_RELEASE_PAGE,
    UPLOADER_VERSION,
    UploaderUpdateCoordinator,
    acquire_single_instance_lock,
)

SERVICE = "com.starfie1d.rivalhub-demo-uploader"
PREFIX = "/api/integrations/dak"
MAX_ARCHIVE_BYTES = 10 * 1024 * 1024
MAX_MANIFEST_BYTES = 1024 * 1024
SHA256 = re.compile(r"[0-9a-f]{64}")
log = logging.getLogger("rivalhub-uploader")


def normalize_origin(value: str) -> str:
    parsed = urllib.parse.urlsplit(value.strip())
    if parsed.username or parsed.password or not parsed.hostname:
        raise ValueError("地址不能包含账号密码")
    local = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
    if parsed.scheme != "https" and not (parsed.scheme == "http" and local):
        raise ValueError("请使用 HTTPS 网站地址；HTTP 仅支持本机开发")
    return f"{parsed.scheme}://{parsed.netloc}"


def credential(origin: str, value: str | None = None) -> str | bool | None:
    account = hashlib.sha256(origin.encode()).hexdigest()
    if sys.platform == "win32":
        return (
            _windows_credential_get(SERVICE, account)
            if value is None
            else _windows_credential_set(SERVICE, account, value)
        )
    if sys.platform != "darwin":
        raise RuntimeError("当前系统不支持安全凭据存储，请使用 Windows 或 macOS")
    return (
        _macos_credential_get(SERVICE, account)
        if value is None
        else _macos_credential_set(SERVICE, account, value)
    )


def delete_credential(origin: str) -> bool:
    account = hashlib.sha256(origin.encode()).hexdigest()
    if sys.platform == "win32":
        return _windows_credential_delete(SERVICE, account)
    if sys.platform != "darwin":
        raise RuntimeError("当前系统不支持安全凭据存储")
    return _macos_credential_delete(SERVICE, account)


class UploaderApi:
    def __init__(self, userdata: Path):
        self._window = None
        self._transport = UploaderTransport()
        self._userdata = userdata
        self._metadata = userdata / "connection.json"
        self._temp = tempfile.TemporaryDirectory(prefix="rivalhub-uploader-")
        self._files: dict[str, Path] = {}
        self._jobs: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._closed = False
        self._cancel_event = threading.Event()
        self._export_threads: set[threading.Thread] = set()
        self._active_requests = 0
        self._busy_tokens: set[str] = set()
        self._draining = False
        self._origin = ""
        self._connection_rollback = None
        self._updater = UploaderUpdateCoordinator(
            userdata,
            current_version=UPLOADER_VERSION,
            is_idle=self._is_idle,
            begin_drain=self._begin_drain,
            cancel_drain=self._cancel_drain,
            request_exit=self._request_exit,
        )

    def _is_idle(self) -> bool:
        with self._lock:
            return (
                not self._busy_tokens
                and self._active_requests == 0
                and not self._export_threads
                and not any(job["state"] == "running" for job in self._jobs.values())
            )

    def _begin_drain(self) -> None:
        with self._lock:
            self._draining = True

    def _cancel_drain(self) -> None:
        with self._lock:
            self._draining = False

    def _request_exit(self) -> None:
        window = self._window
        if window is not None:
            threading.Timer(0.25, window.destroy).start()

    def set_busy(self, busy: bool, token: str = "") -> bool:
        key = token or "__default__"
        should_try_apply = False
        with self._lock:
            if busy:
                if self._draining:
                    return False
                self._busy_tokens.add(key)
                return True
            self._busy_tokens.discard(key)
            should_try_apply = not self._busy_tokens
        if should_try_apply and self._updater.snapshot().get("status") == "ready":
            self._updater.try_apply_if_idle()
        return True

    def update_status(self) -> dict:
        return self._updater.snapshot()

    def check_update(self) -> dict:
        return self._updater.request_check()

    def cancel_update(self) -> dict:
        return self._updater.cancel()

    def retry_update(self) -> dict:
        return self._updater.retry()

    def open_update_download(self) -> bool:
        if not webbrowser.open(OFFICIAL_RELEASE_PAGE):
            raise RuntimeError("BROWSER_OPEN：无法打开浏览器，请手动访问 GitHub Releases 下载")
        return True

    def connection(self) -> dict:
        if not self._metadata.exists():
            return {"baseUrl": "", "connected": False}
        data = json.loads(self._metadata.read_text())
        self._origin = normalize_origin(data["baseUrl"])
        return {**data, "connected": bool(credential(self._origin))}

    def configure(self, base_url: str, cancel_pairing_id: str = "") -> bool:
        origin = normalize_origin(base_url)
        with self._lock:
            if cancel_pairing_id:
                data = json.loads(self._metadata.read_text()) if self._metadata.exists() else {}
                rollback = self._connection_rollback
                # A late cancel may only undo the credential written by this attempt.
                if (
                    data.get("pairingId") != cancel_pairing_id
                    or data.get("baseUrl") != origin
                    or not rollback
                    or rollback[0] != cancel_pairing_id
                ):
                    return True
                self._restore_connection(origin, rollback)
                self._connection_rollback = None
                return True
            self._origin = origin
            return True

    def save_connection(self, pairing_id: str, token: str, base_url: str = "") -> bool:
        with self._lock:
            if base_url and normalize_origin(base_url) != self._origin:
                raise RuntimeError("PAIRING_SUPERSEDED：连接已更换，请重新授权")
            return self._save_connection(pairing_id, token)

    def _restore_connection(self, origin: str, rollback) -> None:
        _, previous, previous_token, replaced_token = rollback
        if replaced_token:
            if not credential(origin, replaced_token):
                raise RuntimeError("CREDENTIAL_ROLLBACK：无法恢复原网站授权")
        elif not delete_credential(origin):
            raise RuntimeError("CREDENTIAL_ROLLBACK：无法清除本次授权")
        previous_origin = normalize_origin(previous["baseUrl"]) if previous else ""
        if (
            previous_origin
            and previous_origin != origin
            and previous_token
            and not credential(previous_origin, previous_token)
        ):
            raise RuntimeError("CREDENTIAL_ROLLBACK：无法恢复原网站授权")
        current = json.loads(self._metadata.read_text()) if self._metadata.exists() else None
        if current != previous:
            if previous:
                staging = self._metadata.with_suffix(".tmp")
                staging.write_text(json.dumps(previous), encoding="utf-8")
                staging.replace(self._metadata)
            else:
                self._metadata.unlink(missing_ok=True)
        self._origin = previous_origin

    def _save_connection(self, pairing_id: str, token: str) -> bool:
        previous_data = json.loads(self._metadata.read_text()) if self._metadata.exists() else None
        previous_origin = normalize_origin(previous_data["baseUrl"]) if previous_data else None
        previous_token = credential(previous_origin) if previous_origin else None
        replaced_token = (
            previous_token
            if previous_origin == self._origin
            else credential(self._origin)
            if self._origin
            else None
        )
        if not self._origin or not token or not credential(self._origin, token):
            raise RuntimeError(
                "CREDENTIAL_SAVE：系统安全存储拒绝保存授权，请检查钥匙串或凭据管理器"
            )
        origin = self._origin
        rollback = (pairing_id, previous_data, previous_token, replaced_token)
        try:
            if (
                previous_origin
                and previous_origin != origin
                and not delete_credential(previous_origin)
            ):
                raise RuntimeError("CREDENTIAL_REPLACE：无法清除旧网站授权，请检查系统安全存储")
            data = {"baseUrl": origin, "pairingId": pairing_id}
            staging = self._metadata.with_suffix(".tmp")
            staging.write_text(json.dumps(data), encoding="utf-8")
            staging.replace(self._metadata)
        except Exception as primary:
            log_failure(log, primary, "connection.save")
            try:
                self._restore_connection(origin, rollback)
            except Exception as rollback_error:  # noqa: BLE001 - report rollback failure alongside primary.
                log_failure(log, rollback_error, "connection.rollback")
                raise RuntimeError(
                    "CREDENTIAL_ROLLBACK：保存授权失败，且原授权恢复未完成；请检查系统安全存储并重新授权"
                ) from primary
            raise
        self._connection_rollback = rollback
        log.info("connection saved host=%s", urllib.parse.urlsplit(self._origin).hostname)
        return True

    def open_website(self, url: str = "") -> bool:
        target = url or self._origin
        if normalize_origin(target) != self._origin:
            raise ValueError("授权页面必须属于当前 RivalHub 网站")
        if not webbrowser.open(target):
            raise RuntimeError("BROWSER_OPEN：无法打开浏览器，请手动打开 RivalHub 后重试连接")
        return True

    def request(self, path: str, method: str, body=None, key: str | None = None) -> dict:
        allowed = {
            ("/pairing/start", "POST"),
            ("/pairing/poll", "POST"),
            ("/events", "GET"),
            ("/events?seriesDisposition=1", "GET"),
            ("/events?seriesDisposition=1&archiveStatus=1", "GET"),
            ("/evidence", "POST"),
        }
        if (path, method) not in allowed:
            raise ValueError("不支持的请求")
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Uploader-Version": UPLOADER_VERSION,
        }
        if key:
            headers["Idempotency-Key"] = key
        with self._lock:
            if self._draining and (path, method) == ("/evidence", "POST"):
                return {
                    "status": 409,
                    "body": {
                        "error": {
                            "code": "UPDATE_IN_PROGRESS",
                            "message": "程序正在准备安装更新，请等待重启完成后再提交。",
                        }
                    },
                }
        return self._request(
            path,
            method,
            headers,
            body,
            authenticated=not path.startswith("/pairing/"),
        )

    def upload_archive(
        self, key: str, import_id: str, demo_sha256: str, schema_version: str, exporter_version: str
    ) -> dict:
        try:
            archive_import_id = uuid.UUID(import_id)
        except (ValueError, AttributeError, TypeError) as exc:
            raise ValueError("INVALID_IMPORT_ID：网站返回的归档导入 ID 无效") from exc
        if not isinstance(demo_sha256, str) or not SHA256.fullmatch(demo_sha256):
            raise ValueError("INVALID_DEMO_SHA256：Demo SHA-256 格式无效")
        if not isinstance(schema_version, str) or not re.fullmatch(
            r"cs2-demo-format/3\.[0-9]+", schema_version
        ):
            raise ValueError("INVALID_ZIP_MANIFEST：仅支持 3.x ZIP")
        if not isinstance(exporter_version, str) or not re.fullmatch(
            r"[!-~]+/[!-~]+", exporter_version
        ):
            raise ValueError("INVALID_ZIP_MANIFEST：导出器版本格式无效")
        if key not in self._files or self._jobs.get(key, {}).get("state") != "done":
            raise ValueError("ARCHIVE_NOT_READY：临时 ZIP 尚未就绪")
        try:
            with (Path(self._temp.name) / key).open("rb") as source:
                body = source.read(MAX_ARCHIVE_BYTES + 1)
        except FileNotFoundError as exc:
            raise ValueError("ARCHIVE_NOT_READY：临时 ZIP 已不存在，请重试") from exc
        if len(body) > MAX_ARCHIVE_BYTES:
            raise ValueError("ARCHIVE_TOO_LARGE：完整比赛数据包超过 10 MiB")
        headers = {
            "Content-Type": "application/zip",
            "Accept": "application/json",
            "X-Demo-Sha256": demo_sha256,
            "X-Archive-Sha256": hashlib.sha256(body).hexdigest(),
            "X-Schema-Version": schema_version,
            "X-Exporter-Version": exporter_version,
            "X-Uploader-Version": UPLOADER_VERSION,
        }
        return self._request(f"/imports/{archive_import_id}/archive", "PUT", headers, body)

    def _request(
        self, path: str, method: str, headers: dict, body, *, authenticated: bool = True
    ) -> dict:
        origin = self._origin
        if not origin:
            raise ValueError("不支持的请求")
        if authenticated:
            token = credential(origin)
            if not token:
                return {
                    "status": 401,
                    "body": {"error": {"message": "授权不存在，请重新连接 RivalHub"}},
                }
            headers["Authorization"] = f"Bearer {token}"
        status = 0
        request_id = ""

        def response_data(response, response_status):
            nonlocal status, request_id
            status = response_status
            response_headers = getattr(response, "headers", None)
            if response_headers:
                request_id = sanitize_text(response_headers.get("X-Request-Id", ""), 160)
            try:
                data = json.loads(response.data)
            except (ValueError, OSError, http.client.HTTPException) as exc:
                failure = log_failure(log, exc, "http.response")
                failure.update(code="INVALID_RESPONSE", status=status, requestId=request_id)
                return {
                    "status": status,
                    "requestId": request_id,
                    "body": {
                        "error": {
                            "code": "INVALID_RESPONSE",
                            "message": f"网站响应无效 HTTP {status}：{failure['message']}",
                        }
                    },
                    "diagnostic": safe_metadata(failure),
                }
            if not request_id and isinstance(data, dict):
                candidate = data.get("requestId")
                if not isinstance(candidate, str) and isinstance(data.get("error"), dict):
                    candidate = data["error"].get("requestId")
                if isinstance(candidate, str):
                    request_id = sanitize_text(candidate, 160)
            log.info(
                "http method=%s path=%s status=%s requestId=%s", method, path, status, request_id
            )
            result = {"status": status, "body": data}
            if request_id:
                result["requestId"] = request_id
            return result

        try:
            with self._lock:
                self._active_requests += 1
            try:
                if body is not None and headers["Content-Type"] == "application/json":
                    body = json.dumps(body).encode()
                response = self._transport.request(origin, path, method, headers, body)
                return response_data(response, response.status)
            finally:
                with self._lock:
                    self._active_requests -= 1
        except (
            OSError,
            ValueError,
            http.client.HTTPException,
            urllib3.exceptions.HTTPError,
        ) as exc:
            failure = log_failure(log, exc, "http.request")
            failure.update(code="NETWORK", status=status, requestId=request_id)
            return {
                "status": status,
                "requestId": request_id,
                "body": {
                    "error": {
                        "code": "NETWORK",
                        "message": f"NETWORK：无法连接网站，请检查网络和网站地址后重试；{failure['message']}",
                    }
                },
                "diagnostic": safe_metadata(failure),
            }

    def select_demos(self) -> list[dict]:
        import webview

        try:
            paths = self._window.create_file_dialog(
                webview.FileDialog.OPEN,
                allow_multiple=True,
                file_types=("CS2 Demo or Research ZIP (*.dem;*.zip)",),
            )
        except Exception as error:  # native dialog boundary
            log_failure(log, error, "selection.dialog")
            raise RuntimeError("FILE_DIALOG_FAILED：无法打开 Demo 选择器，请重试") from error
        if not paths:
            log.info("selection code=FILE_SELECTION_CANCELLED stage=selection.dialog")
            return []
        result = []
        for ordinal, value in enumerate(paths, 1):
            path = Path(value)
            if path.suffix.lower() not in {".dem", ".zip"}:
                log.info(
                    "selection code=FILE_EXTENSION_REJECTED stage=selection.filter item=%d", ordinal
                )
                continue
            try:
                regular = stat.S_ISREG(path.stat().st_mode)
            except FileNotFoundError:
                log.info("selection code=FILE_MISSING stage=selection.filter item=%d", ordinal)
                continue
            except OSError as error:
                log_failure(log, error, "selection.read")
                continue
            if not regular:
                log.info(
                    "selection code=FILE_TYPE_REJECTED stage=selection.filter item=%d", ordinal
                )
                continue
            key = uuid.uuid4().hex[:12]
            self._files[key] = path
            log.info("demo=%s selected file=%s", key, json.dumps(path.name, ensure_ascii=False))
            result.append({"id": key, "name": path.name})
        if not result:
            raise RuntimeError(
                "FILE_SELECTION_REJECTED：所选文件均无法使用，请选择可读取的 .dem 或 .zip 文件"
            )
        log.info(
            "selection stage=selection.filter accepted=%d rejected=%d",
            len(result),
            len(paths) - len(result),
        )
        return result

    def hash_demo(self, key: str) -> str:
        path = self._files[key]
        if path.suffix.lower() == ".zip":
            try:
                with zipfile.ZipFile(path) as archive, archive.open("manifest.json") as source:
                    raw = source.read(MAX_MANIFEST_BYTES + 1)
                if len(raw) > MAX_MANIFEST_BYTES:
                    raise ValueError("manifest.json 超过 1 MiB")
                digest = json.loads(raw)["demo"]["hash"]
                if not isinstance(digest, str) or not SHA256.fullmatch(digest):
                    raise ValueError("demo.hash 必须是 64 位小写十六进制")
            except (
                OSError,
                EOFError,
                zipfile.BadZipFile,
                zlib.error,
                KeyError,
                ValueError,
                TypeError,
                RuntimeError,
            ) as exc:
                log_failure(log, exc, "hash.manifest")
                raise ValueError(
                    "INVALID_ZIP_MANIFEST：无法读取有效的 manifest.json 或 demo.hash，请重新导出 ZIP"
                ) from exc
        else:
            with path.open("rb") as source:
                digest = hashlib.file_digest(source, "sha256").hexdigest()
        log.info("demo=%s hash complete", key)
        return digest

    def start_export(self, key: str) -> bool:
        with self._lock:
            if self._closed:
                raise RuntimeError("上传器正在关闭")
            if self._draining:
                raise RuntimeError("程序正在准备安装更新，请等待重启完成后再试")
            if key not in self._files:
                raise ValueError("未知 Demo")
            if any(job["state"] == "running" for job in self._jobs.values()):
                raise RuntimeError("已有 Demo 正在解析，请稍候")
            self._jobs[key] = {"state": "running", "progress": 0, "stage": "正在读取 Demo"}
            thread = threading.Thread(target=self._export, args=(key,), daemon=True)
            self._export_threads.add(thread)
            thread.start()
        return True

    def _export(self, key: str):
        temp_out = Path(self._temp.name) / f"{key}.tmp"
        final_out = Path(self._temp.name) / key
        try:

            def progress(stage, fraction):
                stage = sanitize_text(stage, 80)
                fraction = max(0.0, min(1.0, float(fraction)))
                self._jobs[key].update(stage=stage, progress=fraction)
                log.info("demo=%s export stage=%s progress=%.3f", key, stage, fraction)

            source = self._files[key]
            if source.suffix.lower() == ".zip":
                shutil.copyfile(source, temp_out)
            else:
                export_dem_to_zip(
                    source,
                    temp_out,
                    research=True,
                    compress_level=6,
                    progress=progress,
                    cancel_event=self._cancel_event,
                )
            size = temp_out.stat().st_size
            with self._lock:
                if self._closed:
                    temp_out.unlink(missing_ok=True)
                    return
                temp_out.replace(final_out)
                self._jobs[key].update(state="done", size=size, progress=1)
            log.info("demo=%s export complete bytes=%d", key, size)
        except Exception as exc:  # noqa: BLE001 - deliver worker failures to the polling client.
            temp_out.unlink(missing_ok=True)
            failure = log_failure(log, exc, "export:" + self._jobs[key].get("stage", "parse"))
            failure.update(code="PARSE_FAILED", fileId=key)
            self._jobs[key].update(
                state="error",
                error=f"PARSE_FAILED：{failure['message']}",
                diagnostic=safe_metadata(failure),
            )
        finally:
            current = threading.current_thread()
            with self._lock:
                self._export_threads.discard(current)

    def export_status(self, key: str) -> dict:
        return dict(self._jobs[key])

    def read_chunk(self, key: str, offset: int) -> str:
        if key not in self._jobs or self._jobs[key]["state"] != "done" or offset < 0:
            raise ValueError("解析结果尚未就绪")
        with (Path(self._temp.name) / key).open("rb") as source:
            source.seek(offset)
            return base64.b64encode(source.read(1024 * 1024)).decode("ascii")

    def cleanup(self, key: str) -> bool:
        if key not in self._files:
            raise ValueError("未知 Demo")
        (Path(self._temp.name) / key).unlink(missing_ok=True)
        self._jobs.pop(key, None)
        log.info("demo=%s temporary data removed", key)
        return True

    def record(self, key: str, phase: str, code: str = "", diagnostic=None) -> bool:
        # Only controlled identifiers; never accept arbitrary response bodies or tokens into logs.
        if not all(re.fullmatch(r"[A-Za-z0-9_-]{0,64}", value) for value in (key, phase, code)):
            return False
        log.info(
            "demo=%s phase=%s code=%s diagnostic=%s",
            key,
            phase,
            code,
            json.dumps(safe_metadata(diagnostic), ensure_ascii=False),
        )
        return True

    def report_ui_error(self, message: str, stack: str = "", diagnostic=None) -> bool:
        log.error(
            "ui startup error message=%s stack=%s diagnostic=%s",
            json.dumps(sanitize_text(message, 1000)),
            json.dumps(sanitize_text(stack, 4000)),
            json.dumps(safe_metadata(diagnostic), ensure_ascii=False),
        )
        return True

    def export_logs(self) -> bool:
        import webview

        target = self._window.create_file_dialog(
            webview.FileDialog.SAVE, save_filename="rivalhub-uploader.log"
        )
        if not target:
            return False
        destination = target if isinstance(target, str) else target[0]
        return export_safe_logs(log, Path(destination), self._userdata / "uploader.log")

    def close(self):
        self._transport.close()
        self._cancel_event.set()
        with self._lock:
            self._closed = True
            threads = list(self._export_threads)
        for thread in threads:
            if thread is not threading.current_thread():
                thread.join(timeout=15)
        with self._lock:
            try:
                self._temp.cleanup()
            except OSError:
                pass


def main():
    if sys.argv[1:2] == ["--self-check-crypto"]:
        from cs2dak.update_verify import crypto_self_test

        if len(sys.argv) not in {2, 3}:
            raise SystemExit(2)
        result = json.dumps(crypto_self_test()) + "\n"
        try:
            if len(sys.argv) == 3:
                Path(sys.argv[2]).write_text(result, encoding="utf-8")
            elif sys.stdout is not None:
                sys.stdout.write(result)
                sys.stdout.flush()
            else:
                raise SystemExit(2)
        except OSError:
            # Frozen GUI executables may inherit a present but invalid stdout handle.
            raise SystemExit(2) from None
        return

    from cs2dak.uploader_startup import (
        load_windows_runtime,
        log_environment,
        log_failure,
        prerequisite_error,
        setup_logging,
        show_failure,
        windows_runtimes,
    )

    base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "Library" / "Application Support"))
    userdata = base / "RivalHub Demo Uploader"
    logfile = setup_logging(userdata, log)
    api = None
    instance_lock = None
    previous_thread_hook = threading.excepthook

    def thread_failure(args):
        log_failure(log, args.exc_value, "background.thread")
        previous_thread_hook(args)

    threading.excepthook = thread_failure
    stage = "startup.environment"
    try:
        log_environment(log)
        if sys.platform == "win32":
            runtimes = windows_runtimes()
            log.info("windows runtimes=%s", runtimes)
            problem = prerequisite_error(runtimes)
            if problem:
                raise RuntimeError(problem)
            stage = "startup.netfx"
            load_windows_runtime()
        stage = "startup.single-instance"
        instance_lock = acquire_single_instance_lock(userdata / "uploader.instance.lock")
        if instance_lock is None:
            log.info("another uploader instance is already running; exiting")
            show_failure(
                logfile,
                "RivalHub Demo Uploader 已在运行中，请先切换到已打开的窗口。",
            )
            return
        # Import only after persistent diagnostics and Windows preflight are available.
        stage = "startup.webview-import"
        import webview

        stage = "startup.frontend"
        api = UploaderApi(userdata)
        web = Path(sys._MEIPASS) if getattr(sys, "frozen", False) else Path(__file__).parent
        page = web / "rivalhub_uploader_web" / "index.html"
        if not page.is_file():
            raise RuntimeError(
                "前端文件缺失，请重运行官方安装器；开发环境先运行 scripts/package-uploader.sh"
            )
        api._window = webview.create_window(
            "RivalHub Demo Uploader",
            str(page),
            js_api=api,
            width=1080,
            height=800,
            min_size=(820, 640),
        )

        def on_window_shown() -> None:
            log.info("webview shown")
            api._updater.set_window_ready()

        def on_window_loaded() -> None:
            log.info("webview loaded")
            api._updater.set_window_ready()

        if hasattr(api._window.events, "shown"):
            api._window.events.shown += on_window_shown
        api._window.events.loaded += on_window_loaded
        api._updater.start_background_flow()
        stage = "startup.webview-start"
        webview.start(
            private_mode=True, **({"gui": "edgechromium"} if sys.platform == "win32" else {})
        )
    except Exception as exc:
        failure = log_failure(log, exc, stage)
        detail = failure.get("guidance", failure["message"])
        show_failure(logfile, detail)
        raise SystemExit(1) from exc
    finally:
        threading.excepthook = previous_thread_hook
        if api is not None:
            try:
                api.close()
                log.info("closed; temporary exports removed")
            except Exception as exc:  # noqa: BLE001 - Cleanup must not replace an active startup failure.
                log_failure(log, exc, "shutdown.cleanup")
        if instance_lock is not None:
            try:
                instance_lock.close()
            except OSError:
                pass


if __name__ == "__main__":
    main()
