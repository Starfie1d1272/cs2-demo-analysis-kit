"""RivalHub Demo Uploader Windows Inno Setup auto-update coordinator.

Trusted Python host logic only. WebView cannot supply URLs, file paths,
commands, or signing public keys.
"""

from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Sequence

from cs2dak import __version__
from cs2dak.diagnostics import log_failure
from cs2dak.update_verify import (
    UpdateVerificationError,
    UploaderInstallerAsset,
    compare_semver,
    fetch_signed_manifest,
    is_stable_version,
    parse_stable_semver,
    parse_uploader_installer_manifest,
)
from cs2dak.updater import UpdateError, download_with_fallback, sha256_file, updates_dir

PRODUCT_ID = "rivalhub-demo-uploader"
APP_ID = "{7647899F-A612-4C70-9B49-B7D289609F32}"
UNINSTALL_KEY = rf"Software\Microsoft\Windows\CurrentVersion\Uninstall\{APP_ID}_is1"
OFFICIAL_RELEASE_PAGE = "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest"

CHECK_BUDGET_S = 5.0
USER_AGENT = "RivalHub-Demo-Uploader-Updater"
UPDATE_MODE_ARG = "/DAK_UPDATE_RELAUNCH=1"
UPDATE_ID_PREFIX = "/DAK_UPDATE_ID="

# Built-in raw 32-byte Ed25519 public key (base64), paired with the protected
# GitHub Environment secret UPLOADER_UPDATE_SIGNING_KEY (desktop-release).
# Verification fails closed whenever this constant is empty or mismatched.
UPLOADER_MANIFEST_PUBLIC_KEY = "5mVTYMd5EKq1z5lys29WI7HcSHagzrTPtZhjdMSpLwA="
RELEASE_CHANNEL = "stable"

MANIFEST_PAIRS: tuple[tuple[str, str], ...] = (
    (
        "https://dakupdate.starfie1d.top/releases/uploader/latest.json",
        "https://dakupdate.starfie1d.top/releases/uploader/latest.json.sig",
    ),
    (
        "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/uploader-manifest.json",
        "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/uploader-manifest.json.sig",
    ),
)

log = logging.getLogger("rivalhub-uploader.update")


@dataclass(frozen=True)
class ManagedInstallInfo:
    managed: bool
    reason: str
    install_dir: Path | None = None
    installed_version: str = ""


def _read_inno_uninstall_record() -> tuple[str | None, str | None]:
    import winreg

    def read(name: str) -> str | None:
        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER, UNINSTALL_KEY, 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY
            ) as handle:
                value = winreg.QueryValueEx(handle, name)[0]
                return value if isinstance(value, str) else None
        except FileNotFoundError:
            return None

    return read("Inno Setup: App Path"), read("DisplayVersion")


def _read_build_channel(is_frozen: bool) -> str:
    if not is_frozen:
        return "dev"
    marker = Path(getattr(sys, "_MEIPASS", Path(__file__).parent)) / "build-channel.txt"
    if marker.is_file():
        return marker.read_text(encoding="utf-8").strip().lower()
    return RELEASE_CHANNEL


def detect_managed_install(
    userdata_dir: Path,
    *,
    platform: str | None = None,
    frozen: bool | None = None,
    executable: Path | None = None,
    channel: str | None = None,
    registry_reader: Callable[[], tuple[str | None, str | None]] | None = None,
) -> ManagedInstallInfo:
    """Confirm that the current executable matches the Inno Setup per-user record."""
    active_platform = sys.platform if platform is None else platform
    is_frozen = getattr(sys, "frozen", False) if frozen is None else frozen
    exe_path = Path(sys.executable) if executable is None else executable
    active_channel = _read_build_channel(is_frozen) if channel is None else channel

    if active_platform != "win32":
        return ManagedInstallInfo(managed=False, reason="unsupported_platform")
    if not is_frozen:
        return ManagedInstallInfo(managed=False, reason="development")
    if active_channel != "stable":
        return ManagedInstallInfo(managed=False, reason="non_stable_channel")

    reader = _read_inno_uninstall_record if registry_reader is None else registry_reader
    try:
        app_path, installed_version = reader()
    except OSError:
        return ManagedInstallInfo(managed=False, reason="registry_unavailable")

    if not app_path:
        return ManagedInstallInfo(managed=False, reason="unmanaged_or_portable")

    exe_dir = exe_path.resolve(strict=False).parent
    recorded_dir = Path(app_path).resolve(strict=False)
    data_dir = userdata_dir.resolve(strict=False)

    if os.path.normcase(str(exe_dir)) == os.path.normcase(str(data_dir)):
        return ManagedInstallInfo(managed=False, reason="userdata_directory")
    if os.path.normcase(str(exe_dir)) != os.path.normcase(str(recorded_dir)):
        return ManagedInstallInfo(managed=False, reason="unmanaged_or_portable")

    return ManagedInstallInfo(
        managed=True,
        reason="inno_managed",
        install_dir=recorded_dir,
        installed_version=installed_version or "",
    )


def build_inno_update_args(
    installer_path: Path, install_dir: Path, log_path: Path, update_id: str
) -> list[str]:
    """Build the safe argument list for Inno Setup silent update relaunch."""
    if not installer_path.is_file():
        raise UpdateVerificationError("install_failed", "已验证的安装器文件不存在")
    return [
        str(installer_path),
        "/SILENT",
        "/SP-",
        "/NORESTART",
        "/CLOSEAPPLICATIONS",
        "/NORESTARTAPPLICATIONS",
        f"/DIR={install_dir}",
        f"/LOG={log_path}",
        UPDATE_MODE_ARG,
        f"{UPDATE_ID_PREFIX}{update_id}",
    ]


def launch_inno_installer(args: list[str]) -> int:
    """Launch Inno Setup directly via argv list (never through a shell)."""
    kwargs: dict = {"shell": False, "close_fds": True}
    if sys.platform == "win32":
        kwargs["creationflags"] = 0x00000200  # CREATE_NEW_PROCESS_GROUP
    proc = subprocess.Popen(args, **kwargs)  # noqa: S603 - verified local installer path & argv
    return int(proc.pid)


def _read_json(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _write_json_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    staging = path.with_suffix(".tmp")
    staging.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    staging.replace(path)


class UploaderUpdateCoordinator:
    """Coordinates startup check, verified download, idle drain, and Inno relaunch."""

    def __init__(
        self,
        userdata_dir: Path,
        *,
        current_version: str = __version__,
        public_key_b64: str = UPLOADER_MANIFEST_PUBLIC_KEY,
        manifest_pairs: Sequence[tuple[str, str]] = MANIFEST_PAIRS,
        is_idle: Callable[[], bool] = lambda: True,
        begin_drain: Callable[[], None] = lambda: None,
        cancel_drain: Callable[[], None] = lambda: None,
        request_exit: Callable[[], None] = lambda: None,
        install_detector: Callable[[], ManagedInstallInfo] | None = None,
        launcher: Callable[[list[str]], int] = launch_inno_installer,
        opener: Callable | None = None,
        check_budget_s: float = CHECK_BUDGET_S,
        platform: str | None = None,
    ):
        self._userdata = userdata_dir
        self._updates_root = userdata_dir / "updates"
        self._staged_manifest = self._updates_root / "staged-manifest.json"
        self._staged_sig = self._updates_root / "staged-manifest.json.sig"
        self._attempt_meta = self._updates_root / "last-attempt.json"
        self._current_version = current_version
        self._public_key_b64 = public_key_b64
        self._manifest_pairs = tuple(manifest_pairs)
        self._is_idle = is_idle
        self._begin_drain = begin_drain
        self._cancel_drain = cancel_drain
        self._request_exit = request_exit
        self._launcher = launcher
        self._opener = opener
        self._check_budget_s = check_budget_s
        self._platform = sys.platform if platform is None else platform
        self._install_detector = install_detector or (
            lambda: detect_managed_install(userdata_dir, platform=self._platform)
        )

        self._lock = threading.Lock()
        self._cancel_event = threading.Event()
        self._worker: threading.Thread | None = None
        self._session_cancelled = False
        self._ready_to_apply = False
        self._installing = False
        self._asset: UploaderInstallerAsset | None = None
        self._manifest_bytes: bytes | None = None
        self._sig_bytes: bytes | None = None
        self._installer_path: Path | None = None
        self._install_info: ManagedInstallInfo = ManagedInstallInfo(
            managed=False, reason="unchecked"
        )
        self._state: dict = {
            "status": "idle",
            "product": PRODUCT_ID,
            "currentVersion": current_version,
            "targetVersion": "",
            "downloadedBytes": 0,
            "totalBytes": 0,
            "errorCode": "",
            "message": "",
            "managed": False,
            "canRetry": False,
            "canCancel": False,
            "installUrl": OFFICIAL_RELEASE_PAGE,
        }

    def snapshot(self) -> dict:
        with self._lock:
            return dict(self._state)

    def _set_state(self, **changes) -> dict:
        with self._lock:
            self._state.update(changes)
            return dict(self._state)

    def _is_loop_guarded(self, version: str) -> bool:
        record = _read_json(self._attempt_meta)
        if not record or record.get("version") != version:
            return False
        current = parse_stable_semver(self._current_version)
        target = parse_stable_semver(version)
        if current is None or target is None or compare_semver(current, target) >= 0:
            return False
        return record.get("status") in {"launching", "failed"}

    def set_window_ready(self) -> None:
        with self._lock:
            self._ready_to_apply = True

    def _clear_staged_cache(self, installer_path: Path | None = None) -> None:
        self._staged_manifest.unlink(missing_ok=True)
        self._staged_sig.unlink(missing_ok=True)
        if installer_path is not None:
            installer_path.unlink(missing_ok=True)

    def _load_staged_if_valid(self) -> tuple[UploaderInstallerAsset, Path] | None:
        if not self._staged_manifest.is_file() or not self._staged_sig.is_file():
            return None
        try:
            manifest_bytes = self._staged_manifest.read_bytes()
            sig_bytes = self._staged_sig.read_bytes()
            from cs2dak.update_verify import verify_detached_signature

            verify_detached_signature(manifest_bytes, sig_bytes, self._public_key_b64)
            asset = parse_uploader_installer_manifest(
                manifest_bytes,
                current_version=self._current_version,
                expected_platform="windows-x64",
            )
        except (OSError, UpdateVerificationError):
            self._clear_staged_cache()
            return None
        if asset is None:
            self._clear_staged_cache()
            return None
        path = updates_dir(self._updates_root) / asset.name
        if not path.is_file():
            return None
        if path.stat().st_size != asset.size or sha256_file(path).lower() != asset.sha256.lower():
            self._clear_staged_cache(path)
            return None
        return asset, path

    def check(self, *, ignore_loop_guard: bool = False) -> dict:
        """Check for a signed stable update within the shared 5-second budget."""
        info = self._install_detector()
        self._install_info = info
        if not info.managed:
            if info.reason in {"unmanaged_or_portable", "userdata_directory"}:
                return self._set_state(
                    status="unmanaged",
                    managed=False,
                    errorCode="unmanaged",
                    message="当前运行目录不是官方安装版。请下载并运行正式安装器以启用自动更新。",
                    canRetry=False,
                    canCancel=False,
                )
            return self._set_state(
                status="idle",
                managed=False,
                errorCode="",
                message="",
                canRetry=False,
                canCancel=False,
            )

        if not is_stable_version(self._current_version):
            return self._set_state(
                status="idle",
                managed=True,
                errorCode="",
                message="",
                canRetry=False,
                canCancel=False,
            )

        if self._session_cancelled and not ignore_loop_guard:
            return self.snapshot()

        if not self._public_key_b64.strip():
            log.info("update check skipped: built-in Ed25519 public key is not configured")
            return self._set_state(
                status="unconfigured",
                managed=True,
                errorCode="unconfigured",
                message="",
                canRetry=False,
                canCancel=False,
            )

        self._set_state(
            status="checking",
            managed=True,
            errorCode="",
            message="正在检查更新…",
            canRetry=False,
            canCancel=False,
        )

        # Prefer an already verified staged installer for this install session.
        staged = self._load_staged_if_valid()
        if staged is not None:
            asset, path = staged
            if not ignore_loop_guard and self._is_loop_guarded(asset.version):
                return self._set_state(
                    status="failed",
                    targetVersion=asset.version,
                    errorCode="loop_guard",
                    message=f"上次尝试自动安装 {asset.version} 未完成；为避免循环重启，已暂停自动安装，可点击重试或手动下载。",
                    canRetry=True,
                    canCancel=False,
                )
            self._asset = asset
            self._installer_path = path
            return self._set_state(
                status="ready",
                targetVersion=asset.version,
                downloadedBytes=asset.size,
                totalBytes=asset.size,
                errorCode="",
                message=f"更新 {asset.version} 已验证就绪，等待空闲后自动安装…",
                canRetry=False,
                canCancel=False,
            )

        deadline = time.monotonic() + self._check_budget_s
        try:
            manifest_bytes, sig_bytes, manifest_url = fetch_signed_manifest(
                self._manifest_pairs,
                self._public_key_b64,
                deadline=deadline,
                user_agent=USER_AGENT,
                opener=self._opener,
            )
            asset = parse_uploader_installer_manifest(
                manifest_bytes,
                current_version=self._current_version,
                manifest_url=manifest_url,
                expected_platform="windows-x64",
            )
        except UpdateVerificationError as exc:
            log.warning("update check failed code=%s detail=%s", exc.code, exc.message)
            return self._set_state(
                status="failed",
                errorCode=exc.code,
                message=exc.message,
                canRetry=exc.code != "unconfigured",
                canCancel=False,
            )

        if asset is None:
            self._asset = None
            self._manifest_bytes = None
            self._sig_bytes = None
            self._installer_path = None
            return self._set_state(
                status="up_to_date",
                targetVersion="",
                downloadedBytes=0,
                totalBytes=0,
                errorCode="",
                message="",
                canRetry=False,
                canCancel=False,
            )

        if not ignore_loop_guard and self._is_loop_guarded(asset.version):
            return self._set_state(
                status="failed",
                targetVersion=asset.version,
                errorCode="loop_guard",
                message=f"上次尝试自动安装 {asset.version} 未完成；已暂停自动安装，可点击重试或手动下载。",
                canRetry=True,
                canCancel=False,
            )

        self._asset = asset
        self._manifest_bytes = manifest_bytes
        self._sig_bytes = sig_bytes
        self._installer_path = None
        return self._set_state(
            status="available",
            targetVersion=asset.version,
            downloadedBytes=0,
            totalBytes=asset.size,
            errorCode="",
            message=f"发现新版本 {asset.version}，准备下载…",
            canRetry=False,
            canCancel=True,
        )

    def download_and_prepare(self) -> dict:
        asset = self._asset
        manifest_bytes = self._manifest_bytes
        sig_bytes = self._sig_bytes
        if asset is None or manifest_bytes is None or sig_bytes is None:
            return self.snapshot()
        with self._lock:
            if self._session_cancelled:
                return dict(self._state)
        self._set_state(
            status="downloading",
            targetVersion=asset.version,
            downloadedBytes=0,
            totalBytes=asset.size,
            errorCode="",
            message=f"正在下载更新 {asset.version}…",
            canRetry=False,
            canCancel=True,
        )
        dest = updates_dir(self._updates_root) / asset.name

        def on_progress(received: int) -> None:
            self._set_state(downloadedBytes=received, totalBytes=asset.size)

        try:
            download_with_fallback(
                asset.urls,
                dest,
                expected_sha256=asset.sha256,
                expected_size=asset.size,
                on_progress=on_progress,
                user_agent=USER_AGENT,
                cancel_event=self._cancel_event,
            )
        except UpdateError as exc:
            if self._cancel_event.is_set():
                self._session_cancelled = True
                return self._set_state(
                    status="cancelled",
                    errorCode="cancelled",
                    message="已取消本次更新，下次启动将再次检查。",
                    canRetry=True,
                    canCancel=False,
                )
            log_failure(log, exc, "update.download")
            is_integrity = getattr(exc, "stage", "") == "update_download.integrity"
            return self._set_state(
                status="failed",
                errorCode="authenticity" if is_integrity else "network",
                message=(
                    "更新包大小或 SHA-256 校验失败，已拒绝安装。"
                    if is_integrity
                    else "更新包下载失败，当前版本仍可继续使用。"
                ),
                canRetry=True,
                canCancel=False,
            )

        # Persist the exact signed manifest + .sig bytes so restarts re-verify
        # from the built-in Ed25519 trust root instead of trusting plain JSON.
        self._updates_root.mkdir(parents=True, exist_ok=True)
        manifest_tmp = self._staged_manifest.with_suffix(".tmp")
        sig_tmp = self._staged_sig.with_suffix(".tmp")
        manifest_tmp.write_bytes(manifest_bytes)
        sig_tmp.write_bytes(sig_bytes)
        manifest_tmp.replace(self._staged_manifest)
        sig_tmp.replace(self._staged_sig)

        self._installer_path = dest
        return self._set_state(
            status="ready",
            downloadedBytes=asset.size,
            totalBytes=asset.size,
            errorCode="",
            message=f"更新 {asset.version} 已验证就绪，等待当前任务完成后安装…",
            canRetry=False,
            canCancel=False,
        )

    def try_apply_if_idle(self) -> dict:
        """Install the verified staged update once when host window & tasks are idle."""
        with self._lock:
            if self._installing or not self._ready_to_apply:
                return dict(self._state)
            asset = self._asset
            installer = self._installer_path
            install_dir = self._install_info.install_dir
            if (
                asset is None
                or installer is None
                or not self._install_info.managed
                or install_dir is None
            ):
                return dict(self._state)
            if not self._is_idle():
                self._state.update(
                    status="ready",
                    message=f"更新 {asset.version} 已就绪，将在当前上传任务完成后自动安装。",
                    canRetry=False,
                    canCancel=False,
                )
                return dict(self._state)
            self._installing = True
            self._state.update(
                status="draining",
                message=f"正在等待任务收尾并启动安装器 {asset.version}…",
                canRetry=False,
                canCancel=False,
            )

        self._begin_drain()
        # Re-check right after entering drain so no task started concurrently slips through.
        if not self._is_idle():
            self._cancel_drain()
            with self._lock:
                self._installing = False
            return self._set_state(
                status="ready",
                message=f"检测到任务正在进行，更新 {asset.version} 将延后至空闲窗口安装。",
                canRetry=False,
                canCancel=False,
            )

        try:
            if not installer.is_file() or installer.stat().st_size != asset.size:
                raise UpdateVerificationError("authenticity", "待安装文件大小校验失败")
            if sha256_file(installer).lower() != asset.sha256.lower():
                raise UpdateVerificationError("authenticity", "待安装文件 SHA-256 校验失败")
            update_id = uuid.uuid4().hex[:16]
            log_path = self._updates_root / f"setup-{asset.version}-{update_id}.log"
            args = build_inno_update_args(installer, install_dir, log_path, update_id)
            _write_json_atomic(
                self._attempt_meta,
                {
                    "version": asset.version,
                    "updateId": update_id,
                    "status": "launching",
                    "attemptedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                },
            )
            self._launcher(args)
        except Exception as exc:  # noqa: BLE001 - keep existing app usable and preserve diagnostics
            self._cancel_drain()
            with self._lock:
                self._installing = False
            log_failure(log, exc, "update.launch")
            _write_json_atomic(
                self._attempt_meta,
                {
                    "version": asset.version,
                    "status": "failed",
                    "attemptedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                },
            )
            code = exc.code if isinstance(exc, UpdateVerificationError) else "install_failed"
            return self._set_state(
                status="failed",
                errorCode=code,
                message="无法启动更新安装器，原程序和数据未受影响；可重试或手动安装最新版。",
                canRetry=True,
                canCancel=False,
            )

        self._set_state(
            status="installing",
            message=f"正在安装 {asset.version}，程序即将自动重启…",
            canRetry=False,
            canCancel=False,
        )
        self._request_exit()
        return self.snapshot()

    def start_background_flow(self, *, ignore_loop_guard: bool = False) -> None:
        """Run download/apply asynchronously without blocking the UI thread."""
        with self._lock:
            if self._worker is not None and self._worker.is_alive():
                return

            def work() -> None:
                try:
                    state = self.snapshot()
                    if state["status"] in {"idle", "failed", "cancelled"}:
                        state = self.check(ignore_loop_guard=ignore_loop_guard)
                    if state["status"] == "available":
                        state = self.download_and_prepare()
                    if state["status"] == "ready":
                        self.try_apply_if_idle()
                except Exception as exc:  # noqa: BLE001 - isolate background update errors
                    log_failure(log, exc, "update.background")
                    self._set_state(
                        status="failed",
                        errorCode="install_failed",
                        message="自动更新发生异常，可继续使用当前版本或稍后重试。",
                        canRetry=True,
                        canCancel=False,
                    )

            self._worker = threading.Thread(target=work, daemon=True, name="uploader-updater")
            self._worker.start()

    def cancel(self) -> dict:
        self._session_cancelled = True
        self._cancel_event.set()
        if self._state.get("status") in {"available", "downloading"}:
            return self._set_state(
                status="cancelled",
                errorCode="cancelled",
                message="已取消本次更新，下次启动将再次检查。",
                canRetry=True,
                canCancel=False,
            )
        return self.snapshot()

    def retry(self) -> dict:
        self._session_cancelled = False
        self._cancel_event.clear()
        self.start_background_flow(ignore_loop_guard=True)
        return self.snapshot()
