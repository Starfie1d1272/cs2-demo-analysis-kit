"""Download, validate and install runtime archives for the legacy Web Installer."""

from __future__ import annotations

import hashlib
import logging
import os
import shutil
import tempfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Callable, Iterable

from cs2dak.diagnostics import SourceFailures, log_failure

CHUNK = 1 << 20  # 1 MiB
DOWNLOAD_TIMEOUT_S = 30
PERSISTENT_INSTALL_DIRS = ("userdata", "assets", "cache", "updates")


class UpdateError(SourceFailures):
    pass


def sha256_file(path: Path) -> str:
    """文件 sha256（小写 hex）。"""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(CHUNK), b""):
            h.update(block)
    return h.hexdigest()


def updates_dir(updates_root: Path) -> Path:
    """下载暂存目录：放在 updates/downloads，不污染用户资料库。"""
    path = updates_root / "downloads"
    path.mkdir(parents=True, exist_ok=True)
    return path


def safe_extract_zip(zf: zipfile.ZipFile, dest: Path) -> None:
    """Extract a zip without allowing entries to escape ``dest``."""
    root = dest.resolve()
    for member in zf.infolist():
        target = (dest / member.filename).resolve()
        if target != root and root not in target.parents:
            raise UpdateError(f"更新包包含非法路径：{member.filename}")
    zf.extractall(dest)


def _download_one(
    url: str,
    dest: Path,
    on_progress: Callable[[int], None] | None,
    *,
    user_agent: str = "DAK-Studio-Updater",
    timeout_s: float = DOWNLOAD_TIMEOUT_S,
    cancel_event: threading.Event | None = None,
    expected_size: int | None = None,
) -> None:
    received = 0
    req = urllib.request.Request(url, headers={"User-Agent": user_agent})
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:  # noqa: S310 - https URLs from manifest
        with open(dest, "wb") as out:
            while True:
                if cancel_event is not None and cancel_event.is_set():
                    raise UpdateError("下载已取消", "update_download.cancelled")
                block = resp.read(CHUNK)
                if not block:
                    break
                received += len(block)
                if expected_size is not None and received > expected_size:
                    raise ValueError(f"下载超过签名声明大小（上限 {expected_size}）")
                out.write(block)
                if on_progress:
                    on_progress(received)


def download_with_fallback(
    urls: Iterable[str],
    dest: Path,
    expected_sha256: str | None = None,
    expected_size: int | None = None,
    on_progress: Callable[[int], None] | None = None,
    on_mirror: Callable[[int, str], None] | None = None,
    *,
    user_agent: str = "DAK-Studio-Updater",
    timeout_s: float = DOWNLOAD_TIMEOUT_S,
    cancel_event: threading.Event | None = None,
    deadline: float | None = None,
) -> Path:
    """按顺序尝试各 URL，下到 ``dest.part`` 校验通过后原子改名为 ``dest``。

    任一镜像网络失败或校验不符即试下一个；全部失败抛 ``UpdateError``。
    """
    part = dest.with_suffix(dest.suffix + ".part")
    url_list = list(urls)
    if not url_list:
        raise UpdateError("没有可用下载地址")
    failures = UpdateError("所有镜像下载失败", "update_download")
    integrity_failed = False
    for index, url in enumerate(url_list):
        if cancel_event is not None and cancel_event.is_set():
            raise UpdateError("下载已取消", "update_download.cancelled")
        per_request_timeout = timeout_s
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                failures.add(index + 1, TimeoutError("更新下载超时"))
                break
            per_request_timeout = min(timeout_s, max(0.1, remaining))
        if on_mirror:
            on_mirror(index, url)
        try:
            part.unlink(missing_ok=True)
            _download_one(
                url,
                part,
                on_progress,
                user_agent=user_agent,
                timeout_s=per_request_timeout,
                cancel_event=cancel_event,
                expected_size=expected_size,
            )
            actual_size = part.stat().st_size
            if expected_size is not None and actual_size != expected_size:
                integrity_failed = True
                raise ValueError(f"大小不符（期望 {expected_size}，实际 {actual_size}）")
            if expected_sha256:
                actual = sha256_file(part)
                if actual.lower() != expected_sha256.lower():
                    integrity_failed = True
                    raise ValueError("sha256 校验失败")
            part.replace(dest)
            return dest
        except UpdateError as exc:
            if cancel_event is not None and cancel_event.is_set():
                raise
            failures.add(index + 1, exc)
            continue
        except ValueError as exc:
            if "超过签名声明大小" in str(exc):
                integrity_failed = True
            failures.add(index + 1, exc)
            continue
        except Exception as exc:  # noqa: BLE001 - 任何失败都转移到下一个镜像
            failures.add(index + 1, exc)
            continue
        finally:
            try:
                part.unlink(missing_ok=True)
            except OSError as cleanup_error:
                log_failure(
                    logging.getLogger("cs2dak.updater"), cleanup_error, "update_download.cleanup"
                )
    if integrity_failed:
        failures.stage = "update_download.integrity"
    raise failures from None


def _find_app_root(extract_dir: Path, exe_name: str) -> Path:
    """在解压目录里定位含目标 exe 的应用根目录（zip 顶层通常是 dak-studio/）。"""
    direct = extract_dir / exe_name
    if direct.exists():
        return extract_dir
    for candidate in extract_dir.iterdir():
        if candidate.is_dir() and (candidate / exe_name).exists():
            return candidate
    raise UpdateError(f"更新包内未找到 {exe_name}")


def install_runtime_archive(
    zip_path: Path, install_dir: Path, exe_name: str = "dak-studio.exe"
) -> Path:
    """将 runtime ZIP 的 app root 内容安装到选定目录并返回新 exe。

    runtime ZIP 可以带一个顶层 onedir，也可以直接包含 exe。最终安装目录
    始终就是用户选择的目录；userdata/assets/cache/updates 由用户持有，升级时
    不会被 runtime 内容覆盖。
    """
    install_dir = install_dir.resolve()
    install_dir.mkdir(parents=True, exist_ok=True)
    install_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".dak-runtime-", dir=str(install_dir.parent)) as temp:
        extract_dir = Path(temp) / "extract"
        extract_dir.mkdir()
        with zipfile.ZipFile(zip_path) as zf:
            safe_extract_zip(zf, extract_dir)
        archive_root = _find_app_root(extract_dir, exe_name)
        configured = os.environ.get("DAK_STUDIO_DATA_DIR")
        if configured:
            try:
                relative_data = (
                    Path(configured)
                    .expanduser()
                    .resolve(strict=False)
                    .relative_to(install_dir.resolve(strict=False))
                )
            except ValueError:
                relative_data = None
            incoming = {
                path.name.lower()
                for path in archive_root.iterdir()
                if path.name.lower() not in PERSISTENT_INSTALL_DIRS
            }
            if relative_data is not None and (
                not relative_data.parts or relative_data.parts[0].lower() in incoming
            ):
                raise UpdateError(
                    "自定义资料位置会被运行时文件覆盖；安装已停止，未删除原资料。请保留原目录、备份 SQLite 和 Demo ZIP 并联系支持确认安全迁移位置。",
                    "install_runtime.custom_data",
                )

        # 清理旧 installer 产生的 install_dir/<top-level>/... 嵌套 runtime。
        nested_root = install_dir / archive_root.name
        if nested_root != install_dir and (nested_root / exe_name).is_file():
            preserved = [name for name in PERSISTENT_INSTALL_DIRS if (nested_root / name).exists()]
            if preserved:
                raise UpdateError(
                    f"旧嵌套安装目录包含持久资料（{', '.join(preserved)}）；"
                    "安装已停止，未删除旧目录；请备份旧目录及外层安装目录的资料，"
                    "保留原始 ZIP 和 SQLite，并联系支持确认迁移位置后重试。",
                    "install_runtime.persistent_data",
                )
            # Unknown files may be custom user data. Installing the outer runtime
            # does not require deleting the obsolete nested application.

        for source in archive_root.iterdir():
            if source.name in PERSISTENT_INSTALL_DIRS:
                continue
            target = install_dir / source.name
            if target.is_dir() and not target.is_symlink():
                shutil.rmtree(target)
            elif target.exists() or target.is_symlink():
                target.unlink()
            if source.is_dir():
                shutil.copytree(source, target)
            else:
                shutil.copy2(source, target)

    target_exe = install_dir / exe_name
    if not target_exe.is_file():
        raise UpdateError(f"安装后未找到 {exe_name}")
    return target_exe
