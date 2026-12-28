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
OFFICIAL_RELEASE_PAGE = (
    "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases?q=uploader-v"
)

CHECK_BUDGET_S = 5.0
USER_AGENT = "RivalHub-Demo-Uploader-Updater"
UPDATE_MODE_ARG = "/DAK_UPDATE_RELAUNCH=1"
UPDATE_ID_PREFIX = "/DAK_UPDATE_ID="

# Built-in raw 32-byte Ed25519 public key (base64), paired with the protected
# GitHub Environment secret UPLOADER_UPDATE_SIGNING_KEY (desktop-release).
# Verification fails closed whenever this constant is empty or mismatched.
UPLOADER_MANIFEST_PUBLIC_KEY = "5mVTYMd5EKq1z5lys29WI7HcSHagzrTPtZhjdMSpLwA="
RELEASE_CHANNEL = "stable"


def read_uploader_version() -> str:
    """Resolve the independent Uploader version without coupling to Studio tags."""
    if getattr(sys, "frozen", False):
        marker = Path(getattr(sys, "_MEIPASS", Path(__file__).parent)) / "uploader-version.txt"
        if marker.is_file():
            raw = marker.read_text(encoding="utf-8").strip()
            if raw:
                return raw
    pkg = Path(__file__).resolve().parents[3] / "apps" / "rivalhub-uploader" / "package.json"
    if pkg.is_file():
        try:
            raw = json.loads(pkg.read_text(encoding="utf-8")).get("version")
            if isinstance(raw, str) and raw.strip():
                return raw.strip()
        except (OSError, ValueError):
            pass
    return __version__


UPLOADER_VERSION = read_uploader_version()

GITHUB_RELEASES_API = (
    "https://api.github.com/repos/Starfie1d1272/cs2-demo-analysis-kit/releases?per_page=10"
)
GITHUB_RELEASE_TAG_PREFIX = "uploader-v"

MANIFEST_PAIRS: tuple[tuple[str, str], ...] = (
    (
        "https://dakupdate.starfie1d.top/releases/uploader/latest.json",
        "https://dakupdate.starfie1d.top/releases/uploader/latest.json.sig",
    ),
)


def resolve_github_uploader_manifest_pair(
    *, timeout_s: float, user_agent: str = USER_AGENT, opener=None
) -> tuple[str, str] | None:
    """Resolve the newest formal uploader-v* GitHub Release manifest/sig pair."""
    import urllib.request

    if timeout_s <= 0:
        return None
    req = urllib.request.Request(
        GITHUB_RELEASES_API,
        headers={
            "User-Agent": user_agent,
            "Accept": "application/vnd.github+json",
        },
    )
    open_fn = opener if opener is not None else urllib.request.urlopen
    try:
        with open_fn(req, timeout=timeout_s) as resp:  # noqa: S310 - fixed HTTPS GitHub API endpoint
            raw = resp.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            return None
        releases = json.loads(raw)
    except Exception:  # noqa: BLE001 - fallback discovery must never break check error handling
        return None
    if not isinstance(releases, list):
        return None
    for item in releases:
        if not isinstance(item, dict) or item.get("draft") or item.get("prerelease"):
            continue
        tag = item.get("tag_name")
        if not isinstance(tag, str) or not tag.startswith(GITHUB_RELEASE_TAG_PREFIX):
            continue
        version = tag[len(GITHUB_RELEASE_TAG_PREFIX) :]
        if not is_stable_version(version):
            continue
        base = f"https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/download/{tag}"
        return (f"{base}/uploader-manifest.json", f"{base}/uploader-manifest.json.sig")
    return None


log = logging.getLogger("rivalhub-uploader.update")


@dataclass(frozen=True)
class ManagedInstallInfo:
    managed: bool
    reason: str
    install_dir: Path | None = None
    installed_version: str = ""


def read_inno_uninstall_record(key: str = UNINSTALL_KEY) -> tuple[str | None, str | None]:
    import winreg

    def read(name: str) -> str | None:
        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER, key, 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY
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
    return "unmarked"


def acquire_single_instance_lock(lock_path: Path):
    """Acquire an exclusive non-blocking process lock file; return handle or None."""
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    handle = lock_path.open("a+b")
    try:
        handle.seek(0)
        if os.fstat(handle.fileno()).st_size == 0:
            handle.write(b"1")
            handle.flush()
        handle.seek(0)
        if sys.platform == "win32":
            import msvcrt

            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return None
    return handle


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

    reader = read_inno_uninstall_record if registry_reader is None else registry_reader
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
        current_version: str = UPLOADER_VERSION,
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
        product: str = PRODUCT_ID,
        release_page: str = OFFICIAL_RELEASE_PAGE,
        user_agent: str = USER_AGENT,
        parse_manifest: Callable[
            ..., UploaderInstallerAsset | None
        ] = parse_uploader_installer_manifest,
        github_fallback: Callable[..., tuple[str, str] | None]
        | None = resolve_github_uploader_manifest_pair,
        updates_root: Path | None = None,
    ):
        self._userdata = userdata_dir
        self._updates_root = updates_root if updates_root is not None else userdata_dir / "updates"
        self._staged_manifest = self._updates_root / "staged-manifest.json"
        self._staged_sig = self._updates_root / "staged-manifest.json.sig"
        self._attempt_meta = self._updates_root / "last-attempt.json"
        self._current_version = current_version
        self._product = product
        self._user_agent = user_agent
        self._parse_manifest = parse_manifest
        self._github_fallback = github_fallback if tuple(manifest_pairs) == MANIFEST_PAIRS else None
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
        self._pending_run: tuple[int, threading.Event, bool, bool] | None = None
        self._op_seq = 0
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
            "product": product,
            "currentVersion": current_version,
            "targetVersion": "",
            "downloadedBytes": 0,
            "totalBytes": 0,
            "errorCode": "",
            "message": "",
            "managed": False,
            "canRetry": False,
            "canCancel": False,
            "installUrl": release_page,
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
        should_apply = False
        with self._lock:
            if not self._ready_to_apply:
                self._ready_to_apply = True
                should_apply = (
                    not self._session_cancelled
                    and not self._installing
                    and self._state.get("status") == "ready"
                )
        if should_apply:
            self.try_apply_if_idle()

    def _is_op_current(self, op_seq: int | None, cancel_event: threading.Event | None) -> bool:
        with self._lock:
            if self._session_cancelled:
                return False
            if op_seq is not None and op_seq != self._op_seq:
                return False
        return cancel_event is None or not cancel_event.is_set()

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
            asset = self._parse_manifest(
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

    def check(
        self,
        *,
        ignore_loop_guard: bool = False,
        op_seq: int | None = None,
        cancel_event: threading.Event | None = None,
    ) -> dict:
        """Check for a signed stable update within the shared 5-second budget."""
        active_cancel = self._cancel_event if cancel_event is None else cancel_event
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

        if not ignore_loop_guard and not self._is_op_current(op_seq, active_cancel):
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
        if not self._is_op_current(op_seq, active_cancel):
            return self.snapshot()
        if staged is not None:
            asset, path = staged
            if not ignore_loop_guard and self._is_loop_guarded(asset.version):
                # Do not get stuck on a failed older version: drop the stale cache
                # and continue checking online so a newer hotfix release can be found.
                self._clear_staged_cache(path)
            else:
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
            try:
                manifest_bytes, sig_bytes, manifest_url = fetch_signed_manifest(
                    self._manifest_pairs,
                    self._public_key_b64,
                    deadline=deadline,
                    user_agent=self._user_agent,
                    opener=self._opener,
                )
            except UpdateVerificationError:
                remaining = deadline - time.monotonic()
                fallback_pair = (
                    self._github_fallback(
                        timeout_s=remaining,
                        user_agent=self._user_agent,
                        opener=self._opener,
                    )
                    if remaining > 0.2 and self._github_fallback is not None
                    else None
                )
                if fallback_pair is None:
                    raise
                manifest_bytes, sig_bytes, manifest_url = fetch_signed_manifest(
                    (fallback_pair,),
                    self._public_key_b64,
                    deadline=deadline,
                    user_agent=self._user_agent,
                    opener=self._opener,
                )
            asset = self._parse_manifest(
                manifest_bytes,
                current_version=self._current_version,
                manifest_url=manifest_url,
                expected_platform="windows-x64",
            )
        except UpdateVerificationError as exc:
            if not self._is_op_current(op_seq, active_cancel):
                return self.snapshot()
            log.warning("update check failed code=%s detail=%s", exc.code, exc.message)
            return self._set_state(
                status="failed",
                errorCode=exc.code,
                message=exc.message,
                canRetry=exc.code != "unconfigured",
                canCancel=False,
            )

        if not self._is_op_current(op_seq, active_cancel):
            return self.snapshot()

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

    def download_and_prepare(
        self,
        *,
        op_seq: int | None = None,
        cancel_event: threading.Event | None = None,
    ) -> dict:
        active_cancel = self._cancel_event if cancel_event is None else cancel_event
        asset = self._asset
        manifest_bytes = self._manifest_bytes
        sig_bytes = self._sig_bytes
        if asset is None or manifest_bytes is None or sig_bytes is None:
            return self.snapshot()
        if not self._is_op_current(op_seq, active_cancel):
            return self.snapshot()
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
            if self._is_op_current(op_seq, active_cancel):
                self._set_state(downloadedBytes=received, totalBytes=asset.size)

        try:
            download_with_fallback(
                asset.urls,
                dest,
                expected_sha256=asset.sha256,
                expected_size=asset.size,
                on_progress=on_progress,
                user_agent=USER_AGENT,
                cancel_event=active_cancel,
            )
        except UpdateError as exc:
            if not self._is_op_current(op_seq, active_cancel):
                if active_cancel.is_set() and op_seq == self._op_seq:
                    return self._set_state(
                        status="cancelled",
                        errorCode="cancelled",
                        message="已取消本次更新，下次启动将再次检查。",
                        canRetry=True,
                        canCancel=False,
                    )
                return self.snapshot()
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

        # Re-check cancellation under lock before persisting cache or promoting to ready.
        with self._lock:
            stale = self._session_cancelled or (op_seq is not None and op_seq != self._op_seq)
            if stale or active_cancel.is_set():
                if not stale:
                    self._state.update(
                        status="cancelled",
                        errorCode="cancelled",
                        message="已取消本次更新，下次启动将再次检查。",
                        canRetry=True,
                        canCancel=False,
                    )
                snapshot = dict(self._state)
                cancelled = True
            else:
                cancelled = False
                snapshot = {}
        if cancelled:
            dest.unlink(missing_ok=True)
            return snapshot

        # Persist the exact signed manifest + .sig bytes so restarts re-verify
        # from the built-in Ed25519 trust root instead of trusting plain JSON.
        self._updates_root.mkdir(parents=True, exist_ok=True)
        manifest_tmp = self._staged_manifest.with_suffix(".tmp")
        sig_tmp = self._staged_sig.with_suffix(".tmp")
        manifest_tmp.write_bytes(manifest_bytes)
        sig_tmp.write_bytes(sig_bytes)
        manifest_tmp.replace(self._staged_manifest)
        sig_tmp.replace(self._staged_sig)

        with self._lock:
            if (
                self._session_cancelled
                or (op_seq is not None and op_seq != self._op_seq)
                or active_cancel.is_set()
            ):
                self._clear_staged_cache(dest)
                return dict(self._state)
            self._installer_path = dest
            self._state.update(
                status="ready",
                downloadedBytes=asset.size,
                totalBytes=asset.size,
                errorCode="",
                message=f"更新 {asset.version} 已验证就绪，等待当前任务完成后安装…",
                canRetry=False,
                canCancel=False,
            )
            return dict(self._state)

    def try_apply_if_idle(self) -> dict:
        """Install the verified staged update once when host window & tasks are idle."""
        with self._lock:
            if self._installing or not self._ready_to_apply or self._session_cancelled:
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
                    message=f"更新 {asset.version} 已就绪，将在当前任务完成后自动安装。",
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

    def start_background_flow(
        self, *, ignore_loop_guard: bool = False, force: bool = False
    ) -> None:
        """Run check/download/apply on at most one worker thread at a time."""
        with self._lock:
            worker_alive = self._worker is not None and self._worker.is_alive()
            if worker_alive and not force:
                return
            if force:
                self._cancel_event.set()
                self._session_cancelled = False
                self._cancel_event = threading.Event()
                self._op_seq += 1
                if self._state.get("status") not in {"draining", "installing"}:
                    self._state.update(
                        status="checking",
                        errorCode="",
                        message="正在检查更新…",
                        canRetry=False,
                        canCancel=False,
                    )
            elif self._session_cancelled:
                return
            job = (self._op_seq, self._cancel_event, ignore_loop_guard, force)
            if worker_alive:
                self._pending_run = job
                return
            self._pending_run = None

            def work(initial_job: tuple[int, threading.Event, bool, bool]) -> None:
                current_job: tuple[int, threading.Event, bool, bool] | None = initial_job
                while current_job is not None:
                    op_seq, cancel_event, run_ignore_guard, run_force = current_job
                    try:
                        state = self.snapshot()
                        if self._is_op_current(op_seq, cancel_event):
                            if run_force or state["status"] in {
                                "idle",
                                "checking",
                                "failed",
                                "cancelled",
                                "up_to_date",
                            }:
                                state = self.check(
                                    ignore_loop_guard=run_ignore_guard,
                                    op_seq=op_seq,
                                    cancel_event=cancel_event,
                                )
                        if self._is_op_current(op_seq, cancel_event):
                            if state["status"] == "available":
                                state = self.download_and_prepare(
                                    op_seq=op_seq, cancel_event=cancel_event
                                )
                        if self._is_op_current(op_seq, cancel_event):
                            if state["status"] == "ready":
                                self.try_apply_if_idle()
                    except Exception as exc:  # noqa: BLE001 - isolate background update errors
                        if self._is_op_current(op_seq, cancel_event):
                            log_failure(log, exc, "update.background")
                            self._set_state(
                                status="failed",
                                errorCode="install_failed",
                                message="自动更新发生异常，可继续使用当前版本或稍后重试。",
                                canRetry=True,
                                canCancel=False,
                            )
                    with self._lock:
                        if self._pending_run is not None:
                            current_job = self._pending_run
                            self._pending_run = None
                        else:
                            self._worker = None
                            current_job = None

            self._worker = threading.Thread(
                target=work, args=(job,), daemon=True, name=f"{self._product}-updater"
            )
            self._worker.start()

    def request_check(self) -> dict:
        """Trigger a manual check through the single background coordinator."""
        self.start_background_flow(force=True)
        return self.snapshot()

    def cancel(self) -> dict:
        with self._lock:
            self._session_cancelled = True
            self._op_seq += 1
            self._cancel_event.set()
            if self._state.get("status") in {"checking", "available", "downloading"}:
                self._state.update(
                    status="cancelled",
                    errorCode="cancelled",
                    message="已取消本次更新，下次启动将再次检查。",
                    canRetry=True,
                    canCancel=False,
                )
            return dict(self._state)

    def retry(self) -> dict:
        self.start_background_flow(ignore_loop_guard=True, force=True)
        return self.snapshot()
