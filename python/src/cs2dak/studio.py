"""DAK Studio 桌面壳：pywebview 托管 Studio 前端构建产物 + .dem 导出桥。

打包链路（scripts/package.sh）：
  1. pnpm 构建 apps/dak-studio → dist/
  2. dist/ 拷贝到本包 studio_web/（gitignored，构建产物）
  3. PyInstaller（packaging/cs2dak-studio.spec）连同 exporter 打成单一应用

前端通过 window.pywebview.api 调用本桥：
  - pick_dems():        原生文件对话框选 .dem/.zip
  - hash_file_path():   只计算 native .dem 的 raw SHA-256，不启动 exporter
  - export_dem_path():  按路径导出为 v3 ZIP，base64 回传（ZIP 仅 1–3MB）
  - export_dem_bytes(): 按字节导出（Windows 拖拽无路径时的回退）
  - get_drop_path():    拖拽后按文件名解析本机路径（macOS WKWebView）

数据流向与 dev 模式一致：.dem → cs2df → v3 ZIP → 前端 IndexedDB。
.dem 本身不进库，导出的临时 ZIP 用完即删。
"""

from __future__ import annotations

import base64
import hashlib
import inspect
import json
import logging
import os
import re
import shutil
import socket
import sqlite3
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import uuid
import webbrowser
import zipfile
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import wraps
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from logging.handlers import RotatingFileHandler
from pathlib import Path

from cs2dak import __version__, updater
from cs2dak.credentials import (
    _macos_credential_delete,
    _macos_credential_get,
    _macos_credential_set,
    _windows_credential_delete,
    _windows_credential_get,
    _windows_credential_set,
)
from cs2dak.cs2_playback import launch_demo
from cs2dak.cs2df_runner import export_dem_to_zip
from cs2dak.diagnostics import (
    SafeFormatter,
    export_logs,
    log_failure,
    safe_exception,
    safe_metadata,
)

# PyInstaller 打包后 __file__ 指向 Contents/Frameworks/（不含数据文件），
# 实际资源在 sys._MEIPASS 临时目录。未打包时回退到源码目录。
if getattr(sys, "frozen", False):
    WEB_DIR = Path(sys._MEIPASS) / "studio_web"
else:
    WEB_DIR = Path(__file__).parent / "studio_web"

# .tri 碰撞几何资产外置（0.6.4 起）：打包不再内嵌 ~200MB，安装包从 ~220MB 瘦到 ~20MB。
# 运行时首次用到某图时按需从镜像下载到 assets/tris overlay（见 _StudioStaticHandler）。
# 资产与清单托管在自建 R2（与更新包同一镜像层）；缺失只降级（LOS 口径退化），不报错。
TRIS_MANIFEST_URL = "https://dakupdate.starfie1d.top/tris/manifest.json"
TRIS_MANIFEST_TIMEOUT_S = 8
EVENTS_MANIFEST_URL = "https://dakupdate.starfie1d.top/events/manifest.json"
EVENTS_MANIFEST_TIMEOUT_S = 8

# 更新检查引用的镜像源（优先级：R2 → GitHub 直连 → ghproxy×3，与前端 update.ts 一致）。
_MANIFEST_URLS = [
    "https://dakupdate.starfie1d.top/releases/latest-v2.json",
    "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/latest-v2.json",
    "https://ghfast.top/https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/latest-v2.json",
    "https://gh-proxy.com/https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/latest-v2.json",
    "https://ghproxy.net/https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest/download/latest-v2.json",
]
_BETA_MANIFEST_URLS = [
    "https://dakupdate.starfie1d.top/releases/beta/latest.json",
]
_MANIFEST_TIMEOUT_S = 8

RIVALHUB_CREDENTIAL_SERVICE = "com.starfie1d.dak-studio.rivalhub"
RIVALHUB_CREDENTIAL_ACCOUNT = "access-token"
MAX_EXPORT_RESULT_CHUNK_SIZE = 1024 * 1024


def _version_tuple(v: str) -> tuple[int, ...]:
    parts = re.findall(r"\d+", v)[:3]
    return tuple(int(x) for x in parts)


def _sanitize(s: str) -> str:
    for ch in r' <>:"/\|?*':
        s = s.replace(ch, "_")
    while "__" in s:
        s = s.replace("__", "_")
    return s.strip("_")


def _build_zip_name(dem: Path, match_meta: dict) -> str:
    """Build a descriptive filename from match_meta; fallback to dem stem."""
    try:
        date = datetime.fromtimestamp(os.path.getmtime(str(dem))).strftime("%Y-%m-%d")
        map_name = _sanitize(match_meta.get("mapName") or "unknown")
        team_a = _sanitize((match_meta.get("teamA") or {}).get("name") or "")
        team_b = _sanitize((match_meta.get("teamB") or {}).get("name") or "")
        score_a = (match_meta.get("teamA") or {}).get("score", 0)
        score_b = (match_meta.get("teamB") or {}).get("score", 0)
        if team_a and team_b:
            stem = f"{date}_{map_name}_{team_a}-vs-{team_b}_{score_a}-{score_b}"
        else:
            stem = f"{date}_{map_name}_{score_a}-{score_b}_{dem.stem}"
        return f"{stem}.zip"
    except Exception:
        return f"{dem.stem}.zip"


def _appdata_userdata() -> Path:
    """系统级用户数据目录（0.1.4 引入的旧位置，现仅作迁移源与回退）。"""
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / "DAK Studio"
    elif sys.platform == "win32":
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming")) / "DAK Studio"
    else:
        base = Path.home() / ".dak-studio"
    return base / "userdata"


def _studio_userdata() -> Path:
    """Persistent user library directory.

    Windows 打包版 → exe 同目录 userdata/（便携式：资料库跟应用走，直观可见、
                     换电脑拷目录即迁移）。目录不可写时回退系统目录。
    macOS   → ~/Library/Application Support/DAK Studio/userdata
    其他/开发模式 → 沿用系统目录。

    首次切换到便携目录时，自动把旧 %APPDATA% 数据整体拷贝过来，
    避免 0.1.4/0.1.5 用户升级后资料库"清空"。
    """
    if configured := os.environ.get("DAK_STUDIO_DATA_DIR"):
        path = Path(configured).expanduser()
        if not path.is_absolute():
            raise ValueError("DAK_STUDIO_DATA_DIR must be an absolute directory")
        path.mkdir(parents=True, exist_ok=True)
        return path
    if sys.platform == "win32" and getattr(sys, "frozen", False):
        portable = Path(sys.executable).parent / "userdata"
        try:
            legacy = _appdata_userdata()
            if not portable.exists() and legacy.exists():
                shutil.copytree(legacy, portable)
            portable.mkdir(parents=True, exist_ok=True)
            # 写权限探测：Program Files 下创建成功但写入会失败
            probe = portable / ".write-probe"
            probe.write_text("ok")
            probe.unlink()
            return portable
        except OSError:
            pass  # 不可写：回退系统目录
    path = _appdata_userdata()
    path.mkdir(parents=True, exist_ok=True)
    return path


def _sibling_dir(userdata: Path, name: str) -> Path:
    return userdata.parent / name if userdata.name == "userdata" else userdata / name


def _assets_dir_for(userdata: Path) -> Path:
    return _sibling_dir(userdata, "assets")


def _cache_dir_for(userdata: Path) -> Path:
    return _sibling_dir(userdata, "cache")


def _updates_dir_for(userdata: Path) -> Path:
    return _sibling_dir(userdata, "updates")


def _logs_dir_for(userdata: Path) -> Path:
    return _cache_dir_for(userdata) / "logs"


def _move_missing(src: Path, dst: Path) -> None:
    try:
        if not src.exists() or src.resolve() == dst.resolve():
            return
        dst.parent.mkdir(parents=True, exist_ok=True)
        if not dst.exists():
            shutil.move(str(src), str(dst))
            return
        if src.is_dir() and dst.is_dir():
            for child in src.iterdir():
                target = dst / child.name
                if not target.exists():
                    shutil.move(str(child), str(target))
            try:
                src.rmdir()
            except OSError:
                pass
    except OSError:
        pass


def _migrate_storage_layout(userdata: Path) -> None:
    """Move pre-0.8 mixed userdata children into lifecycle-specific siblings."""
    assets = _assets_dir_for(userdata)
    cache = _cache_dir_for(userdata)
    updates = _updates_dir_for(userdata)
    _move_missing(userdata / "bundled-events", assets / "bundled-events")
    _move_missing(userdata / "tris", assets / "tris")
    _move_missing(userdata / "install-manifest.json", assets / "install-manifest.json")
    _move_missing(userdata / "cache", cache)
    _move_missing(userdata / "updates", updates / "downloads")
    _move_missing(userdata / "studio-web", cache / "studio-web")
    _move_missing(userdata / ".studio-web-old", cache / ".studio-web-old")
    for stage in userdata.glob(".studio-web-*"):
        _move_missing(stage, cache / stage.name)
    _move_missing(userdata / "studio.log", _logs_dir_for(userdata) / "studio.log")


log = logging.getLogger("cs2dak.studio")


class _StudioStaticHandler(SimpleHTTPRequestHandler):
    """Static file handler with real cache headers for large immutable assets.

    `/tris/<map>.tri` 支持 overlay + 按需下载：
      1. assets/tris 下存在同名文件 → 优先提供（外置资产，手动放置或已下载）；
      2. 打包内置（去内置化后通常不存在）→ 回退提供；
      3. 都没有 → 命中 GET 时按 tris-manifest 从镜像下载到 overlay，再提供。
    下载失败只降级（跳过静态墙体 LOS），不报错。同图多场并行导入按文件名加锁去重。

    `/bundled-events/` overlay：assets/bundled-events 优先，回退 WEB_DIR/bundled-events。
    不做按需下载（events 由 installer 预装或 health check 修复）。
    """

    overlay_tris: Path | None = None
    overlay_bundled_events: Path | None = None
    overlay_web: Path | None = None
    _tri_locks: dict[str, threading.Lock] = {}
    _tri_locks_guard = threading.Lock()
    _tris_manifest: dict | None = None

    def log_message(self, format: str, *args) -> None:  # noqa: A002 - stdlib signature
        log.debug("static: " + format, *args)

    def do_GET(self) -> None:  # noqa: N802 - stdlib signature
        urlpath = urllib.parse.urlparse(self.path).path
        if urlpath.startswith("/tris/") and urlpath.endswith(".tri"):
            self._ensure_tri(os.path.basename(urlpath))
        super().do_GET()

    @classmethod
    def _tri_lock(cls, filename: str) -> threading.Lock:
        with cls._tri_locks_guard:
            lock = cls._tri_locks.get(filename)
            if lock is None:
                lock = threading.Lock()
                cls._tri_locks[filename] = lock
            return lock

    @classmethod
    def _tris_manifest_load(cls) -> dict | None:
        """拉一次 tris-manifest 并缓存（仅成功缓存；失败下次仍可重试）。"""
        if cls._tris_manifest is not None:
            return cls._tris_manifest
        try:
            req = urllib.request.Request(
                TRIS_MANIFEST_URL, headers={"User-Agent": "DAK-Studio-Tri"}
            )
            with urllib.request.urlopen(req, timeout=TRIS_MANIFEST_TIMEOUT_S) as resp:  # noqa: S310 - https
                cls._tris_manifest = json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001 - 缺失只降级
            log.warning("拉取 tris-manifest 失败：%s", exc)
            return None
        return cls._tris_manifest

    def _ensure_tri(self, filename: str) -> None:
        """overlay/内置都缺时，按 manifest 把该图 .tri 下到 overlay。失败静默降级。"""
        overlay = self.overlay_tris
        if overlay is None:
            return
        dest = overlay / filename
        if dest.is_file() or (WEB_DIR / "tris" / filename).is_file():
            return
        manifest = self._tris_manifest_load()
        if not manifest:
            return
        stem = filename[:-4]  # 去掉 .tri
        entry = (manifest.get("maps") or {}).get(stem)
        if not isinstance(entry, dict) or not entry.get("urls"):
            return
        with self._tri_lock(filename):
            if dest.is_file():  # 并发下另一线程已下完
                return
            try:
                updater.download_with_fallback(
                    list(entry["urls"]),
                    dest,
                    expected_sha256=entry.get("sha256"),
                    expected_size=entry.get("size"),
                )
                log.info("按需下载 .tri 完成：%s", filename)
            except Exception as exc:  # noqa: BLE001 - 缺失只降级
                log.warning("按需下载 .tri 失败 %s：%s", filename, exc)

    def translate_path(self, path: str) -> str:
        default = super().translate_path(path)
        urlpath = urllib.parse.urlparse(path).path

        # 前端增量包 overlay：完整 dist 解压到 cache/studio-web 后优先提供。
        overlay_web = self.overlay_web
        if overlay_web is not None:
            rel = "index.html" if urlpath in ("", "/") else urlpath.lstrip("/")
            candidate = overlay_web / rel
            if candidate.is_file():
                return str(candidate)

        # /tris/ overlay：assets/tris 优先于内置
        overlay = self.overlay_tris
        if overlay is not None and urlpath.startswith("/tris/"):
            name = os.path.basename(urlpath)
            candidate = overlay / name
            if candidate.is_file():
                return str(candidate)

        # /bundled-events/ overlay：assets/bundled-events 优先于内置
        overlay_be = self.overlay_bundled_events
        if overlay_be is not None and urlpath.startswith("/bundled-events/"):
            name = os.path.basename(urlpath)
            candidate = overlay_be / name
            if candidate.is_file():
                return str(candidate)

        return default

    def end_headers(self) -> None:
        path = urllib.parse.urlparse(self.path).path
        if path == "/" or path.endswith("/index.html"):
            self.send_header("Cache-Control", "no-cache")
        elif (
            path.startswith("/tris/")
            or path.startswith("/bundled-events/")
            or (path.startswith("/vendor/cs2-assets/") and not path.endswith("/manifest.json"))
        ):
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        elif path.startswith("/assets/"):
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        super().end_headers()


def _find_static_port(start: int = 51780) -> int:
    """Prefer a stable localhost port so WebView storage origin stays predictable."""
    for port in range(start, start + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                continue
            return port
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _start_static_server(
    root: Path,
    overlay_tris: Path | None = None,
    overlay_bundled_events: Path | None = None,
    overlay_web: Path | None = None,
) -> tuple[ThreadingHTTPServer, str]:
    from functools import partial

    port = _find_static_port()
    if overlay_tris is not None:
        # 类属性形式注入 overlay 目录（partial 只能传 handler __init__ 参数）。
        _StudioStaticHandler.overlay_tris = overlay_tris
    if overlay_bundled_events is not None:
        _StudioStaticHandler.overlay_bundled_events = overlay_bundled_events
    if overlay_web is not None:
        _StudioStaticHandler.overlay_web = overlay_web
    handler = partial(_StudioStaticHandler, directory=str(root))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=server.serve_forever, name="dak-studio-static", daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{port}/index.html"
    log.info("static server: %s -> %s", url, root)
    return server, url


def _valid_web_overlay(path: Path) -> Path | None:
    if not (path / "index.html").is_file():
        return None
    try:
        version = json.loads((path / "version.json").read_text(encoding="utf-8")).get("version")
        if isinstance(version, str) and _version_tuple(version) >= _version_tuple(__version__):
            return path
    except Exception:
        return None
    return None


def _setup_logging(logs_dir: Path) -> Path | None:
    """File log in cache/logs + stderr. The log is the user-facing
    answer to "解析到底开始了没有" when the UI looks stuck."""
    # Configure our own logger even when a host already configured root logging.
    for handler in list(log.handlers):
        log.removeHandler(handler)
        handler.close()
    handlers: list[logging.Handler] = [logging.StreamHandler()]
    active_path: Path | None = None
    failures: list[OSError] = []
    # Keep diagnostics available when the installation/userdata directory is read-only.
    for directory in (logs_dir, Path(tempfile.gettempdir()) / "dak-studio-logs"):
        try:
            directory.mkdir(parents=True, exist_ok=True)
            candidate = directory / "studio.log"
            handlers.append(
                RotatingFileHandler(
                    candidate,
                    maxBytes=2 * 1024 * 1024,
                    backupCount=3,
                    encoding="utf-8",
                )
            )
            active_path = candidate
            break
        except OSError as exc:
            failures.append(exc)
    for handler in handlers:
        handler.setFormatter(SafeFormatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
        log.addHandler(handler)
    log.setLevel(logging.INFO)
    log.propagate = False
    for failure in failures:
        log_failure(log, failure, "logging.setup")
    return active_path


class _ExportJob:
    """One background .dem→ZIP export. Status is polled over the JS bridge
    with tiny payloads; the resulting ZIP is staged on disk and fetched in
    bounded base64 chunks so Python never retains a second full representation."""

    def __init__(self, path: str) -> None:
        self.id = uuid.uuid4().hex
        self.path = path
        self.started = time.monotonic()
        self.state = "running"  # running | done | error
        self.stage = "排队中"
        self.progress = 0.0
        self.error: str | None = None
        self.diagnostic: dict | None = None
        self.file_name: str | None = None
        self.result_path: Path | None = None
        self.result_size = 0

    def status(self) -> dict:
        return {
            "id": self.id,
            "state": self.state,
            "stage": self.stage,
            "progress": round(self.progress, 3),
            "elapsedSeconds": round(time.monotonic() - self.started, 1),
            "error": self.error,
            "diagnostic": self.diagnostic,
            "fileName": self.file_name,
            "resultSize": self.result_size,
        }


class _UpdateJob:
    """One background download for an in-app update. Polled over the bridge."""

    def __init__(self, urls: list[str], sha256: str, size: int, name: str) -> None:
        self.id = uuid.uuid4().hex
        self.urls = urls
        self.sha256 = sha256
        self.size = size
        self.name = name
        self.state = "downloading"  # downloading | verifying | ready | applying | error
        self.stage = "准备中"
        self.received = 0
        self.error: str | None = None
        self.staged_path: Path | None = None

    def status(self) -> dict:
        progress = (self.received / self.size) if self.size else 0.0
        return {
            "jobId": self.id,
            "state": self.state,
            "stage": self.stage,
            "progress": round(min(progress, 1.0), 3),
            "error": self.error,
            "receivedBytes": self.received,
        }


class _GateLease:
    def __init__(self, release):
        self._release = release

    def close(self):
        if self._release is not None:
            release, self._release = self._release, None
            release()


class _ProcessLibraryGate:
    """One OS gate per library/process, with explicit local shared leases."""

    def __init__(self):
        self.condition = threading.Condition()
        self.readers = 0
        self.shared_handle = None
        self.exclusive_owner = None
        self.exclusive_depth = 0
        self.exclusive_handle = None

    def acquire(self, open_gate, *, exclusive):
        thread = threading.get_ident()
        with self.condition:
            if self.exclusive_owner == thread:
                self.exclusive_depth += 1
                return _GateLease(self._release_exclusive)
            if exclusive:
                while self.exclusive_owner is not None or self.readers:
                    self.condition.wait()
                self.exclusive_handle = open_gate(exclusive=True)
                self.exclusive_owner = thread
                self.exclusive_depth = 1
                return _GateLease(self._release_exclusive)
            while self.exclusive_owner is not None:
                self.condition.wait()
            if not self.readers:
                self.shared_handle = open_gate(exclusive=False)
            self.readers += 1
            return _GateLease(self._release_shared)

    def _release_shared(self):
        with self.condition:
            self.readers -= 1
            if not self.readers:
                handle, self.shared_handle = self.shared_handle, None
                try:
                    handle.close()
                finally:
                    self.condition.notify_all()

    def _release_exclusive(self):
        with self.condition:
            self.exclusive_depth -= 1
            if not self.exclusive_depth:
                handle, self.exclusive_handle = self.exclusive_handle, None
                try:
                    handle.close()
                finally:
                    self.exclusive_owner = None
                    self.condition.notify_all()


_library_gate_registry_lock = threading.Lock()
_library_gate_registry: dict[Path, _ProcessLibraryGate] = {}


def _shared_library_mutation(method):
    @wraps(method)
    def guarded(self, *args, **kwargs):
        handle = self._library_gate(exclusive=False)
        try:
            return method(self, *args, **kwargs)
        finally:
            handle.close()

    # pywebview uses getfullargspec rather than following __wrapped__.
    guarded.__signature__ = inspect.signature(method)
    return guarded


def _exclusive_maintenance(method):
    @wraps(method)
    def guarded(self, *args, **kwargs):
        with self._exclusive_library_maintenance():
            return method(self, *args, **kwargs)

    guarded.__signature__ = inspect.signature(method)
    return guarded


class StudioApi:
    """Bridge exposed to the Studio frontend as window.pywebview.api.*"""

    def __init__(self) -> None:
        self._window = None  # set in main() after window creation
        self._jobs: dict[str, _ExportJob] = {}
        self._export_threads: set[threading.Thread] = set()
        self._export_threads_lock = threading.Lock()
        self._sync_exports_done = threading.Condition(self._export_threads_lock)
        self._active_sync_exports = 0
        self._closed = False
        self._cancel_event = threading.Event()
        self._update_jobs: dict[str, _UpdateJob] = {}
        self._event_sessions: dict[str, dict] = {}
        self._event_download_jobs: dict[str, _UpdateJob] = {}
        self._event_maker_sessions: dict[str, Path] = {}
        self._userdata = _studio_userdata()
        with self._exclusive_library_maintenance():
            _migrate_storage_layout(self._userdata)
        self._db_lock = threading.Lock()
        self._demo_commit_handles: dict[str, list] = {}
        self._demo_commit_guard = threading.Lock()
        self._db: sqlite3.Connection | None = None

    @contextmanager
    def _track_sync_export(self):
        with self._export_threads_lock:
            if self._closed:
                raise RuntimeError("DAK Studio 正在关闭")
            self._active_sync_exports += 1
        try:
            yield
        finally:
            with self._export_threads_lock:
                self._active_sync_exports -= 1
                self._sync_exports_done.notify_all()

    def close(self) -> None:
        """Stop accepting exports, cancel active exports, wait, then clean up."""
        with self._export_threads_lock:
            self._closed = True
            threads = list(self._export_threads)
        self._cancel_event.set()
        for thread in threads:
            if thread is not threading.current_thread():
                thread.join(timeout=15)
        with self._export_threads_lock:
            self._sync_exports_done.wait_for(lambda: self._active_sync_exports == 0, timeout=15)
        for job in list(self._jobs.values()):
            if job.result_path is not None:
                try:
                    job.result_path.unlink(missing_ok=True)
                except OSError:
                    pass
                job.result_path = None
                job.result_size = 0
        for session_id in list(self._event_maker_sessions):
            self.event_maker_cleanup(session_id)

    def _assets_dir(self) -> Path:
        return _assets_dir_for(self._userdata)

    def _cache_dir(self) -> Path:
        return _cache_dir_for(self._userdata)

    def _updates_dir(self) -> Path:
        return _updates_dir_for(self._userdata)

    def _logs_dir(self) -> Path:
        return _logs_dir_for(self._userdata)

    def _bundled_events_dir(self) -> Path:
        return self._assets_dir() / "bundled-events"

    def _install_manifest_path(self) -> Path:
        return self._assets_dir() / "install-manifest.json"

    def _web_overlay_dir(self) -> Path:
        return self._cache_dir() / "studio-web"

    def _library_gate(self, *, exclusive: bool):
        path = self._userdata.resolve()
        with _library_gate_registry_lock:
            state = _library_gate_registry.setdefault(path, _ProcessLibraryGate())
        return state.acquire(self._open_library_gate, exclusive=exclusive)

    def _open_library_gate(self, *, exclusive: bool):
        """Coordinate short commits with whole-library maintenance across processes."""
        self._userdata.mkdir(parents=True, exist_ok=True)
        handle = (self._userdata / "library-maintenance.lock").open("a+b")
        try:
            if sys.platform == "win32":
                import msvcrt

                handle.seek(0, os.SEEK_END)
                if handle.tell() == 0:
                    handle.write(b"\0")
                    handle.flush()
                handle.seek(0)
                # msvcrt has no shared mode: short commits serialize on Windows.
                msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
            else:
                import fcntl

                fcntl.flock(handle.fileno(), fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH)
            return handle
        except BaseException:
            handle.close()
            raise

    @contextmanager
    def _exclusive_library_maintenance(self):
        handle = self._library_gate(exclusive=True)
        try:
            yield
        finally:
            handle.close()

    def storage_demo_commit_begin(self, keys: list[str]) -> str:
        """Hold process-safe locks for one short library commit; OS releases on exit."""
        ordered = sorted(set(keys))
        if (
            not ordered
            or len(ordered) > 32
            or any(not isinstance(key, str) or len(key) > 1024 for key in ordered)
        ):
            raise ValueError("invalid library commit keys")
        lock_dir = self._userdata / "commit-locks"
        lock_dir.mkdir(parents=True, exist_ok=True)
        handles = [self._library_gate(exclusive=False)]
        try:
            for key in ordered:
                path = lock_dir / hashlib.sha256(key.encode("utf-8")).hexdigest()
                handle = path.open("a+b")
                handles.append(handle)
                if sys.platform == "win32":
                    import msvcrt

                    handle.seek(0, os.SEEK_END)
                    if handle.tell() == 0:
                        handle.write(b"\0")
                        handle.flush()
                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
                else:
                    import fcntl

                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
            token = uuid.uuid4().hex
            with self._demo_commit_guard:
                self._demo_commit_handles[token] = handles
            return token
        except BaseException:
            for handle in reversed(handles):
                try:
                    handle.close()
                except BaseException:
                    log.exception("Failed to release a library commit lock")
            raise

    def storage_demo_commit_end(self, token: str) -> None:
        with self._demo_commit_guard:
            handles = self._demo_commit_handles.pop(token, None)
        if handles is None:
            raise ValueError("unknown library commit token")
        failure = None
        for handle in reversed(handles):
            try:
                handle.close()
            except BaseException as error:
                failure = failure or error
        if failure is not None:
            raise failure

    # --- native storage -------------------------------------------------
    # 待桌面验证：CI/沙箱没有真实 pywebview 桌面壳。TS 侧已保留 IndexedDB fallback。
    def _conn(self) -> sqlite3.Connection:
        if self._db is None:
            self._userdata.mkdir(parents=True, exist_ok=True)
            db = sqlite3.connect(self._userdata / "studio.sqlite", check_same_thread=False)
            db.execute(
                "create table if not exists records ("
                "namespace text not null, key text not null, value text not null, "
                "primary key (namespace, key))"
            )
            self._db = db
        return self._db

    @_shared_library_mutation
    def storage_records_read(self, refs: list[dict]) -> list[dict]:
        """Read a consistent snapshot of explicitly identified records."""
        with self._db_lock:
            db = self._conn()
            try:
                db.execute("begin")
                result = []
                for ref in refs:
                    row = db.execute(
                        "select value from records where namespace=? and key=?",
                        (ref["namespace"], ref["key"]),
                    ).fetchone()
                    result.append(
                        {
                            **ref,
                            "exists": row is not None,
                            **({"value": json.loads(row[0])} if row is not None else {}),
                        }
                    )
                db.commit()
                return result
            except BaseException:
                db.rollback()
                raise

    @_shared_library_mutation
    def storage_records_compare_and_write(self, expected: list[dict], writes: list[dict]) -> bool:
        """Commit selected record changes only while every observed value still matches."""

        def same_json(left, right) -> bool:
            if isinstance(left, bool) or isinstance(right, bool):
                return type(left) is type(right) and left == right
            if isinstance(left, (int, float)) and isinstance(right, (int, float)):
                return left == right
            if isinstance(left, dict) and isinstance(right, dict):
                return left.keys() == right.keys() and all(
                    same_json(left[key], right[key]) for key in left
                )
            if isinstance(left, list) and isinstance(right, list):
                return len(left) == len(right) and all(same_json(a, b) for a, b in zip(left, right))
            return type(left) is type(right) and left == right

        with self._db_lock:
            db = self._conn()
            try:
                db.execute("begin immediate")
                for record in expected:
                    row = db.execute(
                        "select value from records where namespace=? and key=?",
                        (record["namespace"], record["key"]),
                    ).fetchone()
                    same_value = row is None or same_json(json.loads(row[0]), record.get("value"))
                    if (row is not None) != record["exists"] or not same_value:
                        db.rollback()
                        return False
                for record in writes:
                    if record["kind"] == "delete":
                        db.execute(
                            "delete from records where namespace=? and key=?",
                            (record["namespace"], record["key"]),
                        )
                    elif record["kind"] == "put":
                        value = json.dumps(
                            record["value"], ensure_ascii=False, separators=(",", ":")
                        )
                        db.execute(
                            "insert into records(namespace,key,value) values(?,?,?) on conflict(namespace,key) do update set value=excluded.value",
                            (record["namespace"], record["key"], value),
                        )
                    else:
                        raise ValueError("invalid record mutation")
                db.commit()
                return True
            except BaseException:
                db.rollback()
                raise

    @_shared_library_mutation
    def storage_record_get(self, namespace: str, key: str):
        with self._db_lock:
            row = (
                self._conn()
                .execute(
                    "select value from records where namespace=? and key=?",
                    (namespace, key),
                )
                .fetchone()
            )
        return json.loads(row[0]) if row else None

    @_shared_library_mutation
    def storage_record_get_all(self, namespace: str) -> list:
        with self._db_lock:
            rows = (
                self._conn()
                .execute(
                    "select value from records where namespace=?",
                    (namespace,),
                )
                .fetchall()
            )
        return [json.loads(row[0]) for row in rows]

    @_shared_library_mutation
    def storage_record_entries(self, namespace: str) -> list:
        with self._db_lock:
            rows = (
                self._conn()
                .execute(
                    "select key, value from records where namespace=?",
                    (namespace,),
                )
                .fetchall()
            )
        return [[key, json.loads(value)] for key, value in rows]

    @_shared_library_mutation
    def storage_record_keys(self, namespace: str) -> list[str]:
        with self._db_lock:
            rows = (
                self._conn()
                .execute(
                    "select key from records where namespace=?",
                    (namespace,),
                )
                .fetchall()
            )
        return [row[0] for row in rows]

    @_shared_library_mutation
    def storage_record_put(self, namespace: str, key: str, value) -> None:
        data = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        with self._db_lock:
            self._conn().execute(
                "insert into records(namespace, key, value) values(?, ?, ?) "
                "on conflict(namespace, key) do update set value=excluded.value",
                (namespace, key, data),
            )
            self._conn().commit()

    @_shared_library_mutation
    def storage_record_delete(self, namespace: str, key: str) -> None:
        with self._db_lock:
            self._conn().execute(
                "delete from records where namespace=? and key=?", (namespace, key)
            )
            self._conn().commit()

    @_shared_library_mutation
    def storage_record_delete_prefix(self, namespace: str, prefix: str) -> None:
        with self._db_lock:
            self._conn().execute(
                "delete from records where namespace=? and (key=? or key like ? || '%')",
                (namespace, prefix, prefix),
            )
            self._conn().commit()

    # --- RivalHub connection ------------------------------------------
    # The access token never enters the SQLite records table. The native bridge
    # delegates storage to macOS Keychain or Windows Credential Manager;
    # browser/dev mode keeps it only in the frontend process memory.
    @staticmethod
    def _valid_rivalhub_credential_key(service: str, account: str) -> bool:
        return service == RIVALHUB_CREDENTIAL_SERVICE and account == RIVALHUB_CREDENTIAL_ACCOUNT

    def rivalhub_open_external_url(self, url: str) -> bool:
        parsed = urllib.parse.urlparse(url)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.netloc
            or parsed.username
            or parsed.password
        ):
            return False
        try:
            return bool(webbrowser.open(url, new=0, autoraise=True))
        except OSError:
            return False

    def _rivalhub_credential_call(self, operation: str, service: str, account: str, *args):
        adapters = {
            "win32": {
                "read": _windows_credential_get,
                "write": _windows_credential_set,
                "delete": _windows_credential_delete,
            },
            "darwin": {
                "read": _macos_credential_get,
                "write": _macos_credential_set,
                "delete": _macos_credential_delete,
            },
        }
        if sys.platform not in adapters:
            return None if operation == "read" else False
        try:
            return adapters[sys.platform][operation](service, account, *args)
        except Exception as error:  # noqa: BLE001 - log the safe adapter failure, then re-raise
            log_failure(log, error, f"credential.{operation}")
            raise

    def rivalhub_credential_get(self, service: str, account: str) -> str | None:
        if not self._valid_rivalhub_credential_key(service, account):
            return None
        return self._rivalhub_credential_call("read", service, account)

    def rivalhub_credential_set(self, service: str, account: str, value: str) -> bool:
        if not self._valid_rivalhub_credential_key(service, account) or not value:
            return False
        return self._rivalhub_credential_call("write", service, account, value)

    def rivalhub_credential_delete(self, service: str, account: str) -> bool:
        if not self._valid_rivalhub_credential_key(service, account):
            return False
        return self._rivalhub_credential_call("delete", service, account)

    def _blob_dir(self, namespace: str) -> Path:
        if namespace == "demos":
            path = self._userdata / "demos"
        else:
            path = self._cache_dir() / "blobs" / _sanitize(namespace)
        path.mkdir(parents=True, exist_ok=True)
        return path

    def _blob_path(self, namespace: str, key: str) -> Path:
        name = urllib.parse.quote(key, safe="")
        suffix = ".zip" if namespace == "demos" else ".bin"
        return self._blob_dir(namespace) / f"{name}{suffix}"

    @_shared_library_mutation
    def storage_blob_get(self, namespace: str, key: str) -> str | None:
        path = self._blob_path(namespace, key)
        if not path.exists():
            return None
        return base64.b64encode(path.read_bytes()).decode("ascii")

    @_shared_library_mutation
    def storage_blob_put(self, namespace: str, key: str, dataBase64: str) -> None:  # noqa: N803 - JS bridge name
        self._blob_path(namespace, key).write_bytes(base64.b64decode(dataBase64))

    @_shared_library_mutation
    def storage_blob_delete(self, namespace: str, key: str) -> None:
        try:
            self._blob_path(namespace, key).unlink()
        except FileNotFoundError:
            pass

    @_shared_library_mutation
    def storage_blob_delete_prefix(self, namespace: str, prefix: str) -> None:
        for key in self.storage_blob_keys(namespace):
            if key == prefix or key.startswith(prefix + "\t"):
                self.storage_blob_delete(namespace, key)

    @_shared_library_mutation
    def storage_blob_keys(self, namespace: str) -> list[str]:
        suffix = ".zip" if namespace == "demos" else ".bin"
        return [
            urllib.parse.unquote(path.name[: -len(suffix)])
            for path in self._blob_dir(namespace).glob(f"*{suffix}")
        ]

    # --- Library maintenance -------------------------------------------
    @staticmethod
    def _path_size(path: Path) -> tuple[int, int]:
        if not path.exists():
            return 0, 0
        if path.is_file():
            return path.stat().st_size, 1
        size = 0
        files = 0
        for child in path.rglob("*"):
            if not child.is_file():
                continue
            try:
                size += child.stat().st_size
                files += 1
            except OSError:
                continue
        return size, files

    def storage_overview(self) -> dict:
        """Return user-visible disk usage categories without loading file contents."""
        categories = []
        paths = {
            "database": self._userdata / "studio.sqlite",
            "demos": self._userdata / "demos",
            "cache": self._cache_dir(),
            "bundledEvents": self._bundled_events_dir(),
            "tris": self._assets_dir() / "tris",
            "updates": self._updates_dir(),
            "reports": self._userdata / "reports",
            "logs": self._logs_dir() / "studio.log",
            "backups": self._userdata / "backups",
        }
        for category, path in paths.items():
            size, files = self._path_size(path)
            categories.append({"id": category, "bytes": size, "files": files, "path": str(path)})
        return {"ok": True, "userdata": str(self._userdata), "categories": categories}

    @_exclusive_maintenance
    def storage_backup(self) -> dict:
        """Create a portable backup containing durable records and original ZIPs."""
        backups = self._userdata / "backups"
        backups.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        destination = backups / f"dak-studio-backup-{stamp}.zip"
        with tempfile.TemporaryDirectory(prefix="dak-backup-") as temp_name:
            temp = Path(temp_name)
            snapshot = temp / "studio.sqlite"
            with self._db_lock:
                source = self._conn()
                target = sqlite3.connect(snapshot)
                try:
                    source.backup(target)
                finally:
                    target.close()
            demo_dir = self._userdata / "demos"
            demo_files = sorted(path for path in demo_dir.glob("*.zip") if path.is_file())
            manifest = {
                "version": "cs2-demo-analysis-kit/library-backup-1.0",
                "appVersion": __version__,
                "createdAt": datetime.now().astimezone().isoformat(),
                "demoCount": len(demo_files),
                "includes": ["studio.sqlite", "demos"],
            }
            with zipfile.ZipFile(
                destination, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=3
            ) as archive:
                archive.writestr(
                    "manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2)
                )
                archive.write(snapshot, "studio.sqlite")
                for demo in demo_files:
                    archive.write(demo, f"demos/{demo.name}")
        return {"ok": True, "path": str(destination), "demoCount": len(demo_files)}

    def _pick_backup(self) -> str | None:
        import webview

        result = self._window.create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=False,
            file_types=("DAK Studio Backup (*.zip)", "All files (*.*)"),
        )
        return str(result[0]) if result else None

    def storage_restore(self, path: str | None = None) -> dict:
        """Validate and restore a library backup. The app must restart afterwards."""
        source = Path(path) if path else Path(self._pick_backup() or "")
        if not source.is_file():
            return {"ok": False, "error": "未选择有效备份文件"}
        return self._storage_restore_locked(source)

    @_exclusive_maintenance
    def _storage_restore_locked(self, source: Path) -> dict:
        with tempfile.TemporaryDirectory(prefix="dak-restore-") as temp_name:
            temp = Path(temp_name)
            try:
                with zipfile.ZipFile(source) as archive:
                    names = set(archive.namelist())
                    if "manifest.json" not in names or "studio.sqlite" not in names:
                        return {"ok": False, "error": "备份缺少 manifest.json 或 studio.sqlite"}
                    manifest = json.loads(archive.read("manifest.json"))
                    if manifest.get("version") != "cs2-demo-analysis-kit/library-backup-1.0":
                        return {"ok": False, "error": "不支持的备份版本"}
                    archive.extractall(temp)
            except (OSError, ValueError, zipfile.BadZipFile, json.JSONDecodeError) as exc:
                return {"ok": False, "error": f"备份校验失败：{exc}"}
            restored_db = temp / "studio.sqlite"
            check = sqlite3.connect(restored_db)
            try:
                integrity = check.execute("pragma integrity_check").fetchone()[0]
            finally:
                check.close()
            if integrity != "ok":
                return {"ok": False, "error": f"备份数据库损坏：{integrity}"}
            with self._db_lock:
                self._userdata.mkdir(parents=True, exist_ok=True)
                source_db = sqlite3.connect(restored_db)
                try:
                    source_db.backup(self._conn())
                finally:
                    source_db.close()
                destination_demos = self._userdata / "demos"
                shutil.rmtree(destination_demos, ignore_errors=True)
                source_demos = temp / "demos"
                if source_demos.exists():
                    shutil.copytree(source_demos, destination_demos)
                else:
                    destination_demos.mkdir(parents=True, exist_ok=True)
                # A restored snapshot may contain a revision seen by a still-open window.
                conn = self._conn()
                conn.execute(
                    "insert into records(namespace,key,value) values(?,?,?) "
                    "on conflict(namespace,key) do update set value=excluded.value",
                    ("analysis-state", "revision", json.dumps(uuid.uuid4().hex)),
                )
                conn.commit()
        return {"ok": True, "path": str(source), "restartRequired": True}

    @_exclusive_maintenance
    def storage_cleanup(self, category: str) -> dict:
        """Delete only explicitly rebuildable storage categories."""
        targets = {
            "cache": self._cache_dir(),
            "bundledEvents": self._bundled_events_dir(),
            "tris": self._assets_dir() / "tris",
            "updates": self._updates_dir(),
            "reports": self._userdata / "reports",
            "logs": self._logs_dir() / "studio.log",
        }
        target = targets.get(category)
        if target is None:
            return {"ok": False, "error": "该分类不可自动清理"}
        before, files = self._path_size(target)
        if target.is_dir():
            shutil.rmtree(target, ignore_errors=True)
        else:
            try:
                target.unlink()
            except FileNotFoundError:
                pass
        return {"ok": True, "category": category, "freedBytes": before, "files": files}

    @_exclusive_maintenance
    def storage_repair(self) -> dict:
        """Repair durable Library consistency and compact SQLite."""
        with self._db_lock:
            conn = self._conn()
            integrity = conn.execute("pragma integrity_check").fetchone()[0]
            if integrity != "ok":
                return {"ok": False, "error": f"SQLite integrity_check: {integrity}"}
            record_rows = conn.execute("select key from records where namespace='demos'").fetchall()
            record_keys = {row[0] for row in record_rows}
            blob_keys = set(self.storage_blob_keys("demos"))
            missing_blobs = sorted(record_keys - blob_keys)
            orphan_blobs = sorted(blob_keys - record_keys)
            for key in missing_blobs:
                conn.execute("delete from records where namespace='demos' and key=?", (key,))
            conn.commit()
            conn.execute("vacuum")
        for key in orphan_blobs:
            self.storage_blob_delete("demos", key)
        return {
            "ok": True,
            "integrity": integrity,
            "removedMissingBlobRecords": len(missing_blobs),
            "removedOrphanBlobs": len(orphan_blobs),
        }

    # --- info -----------------------------------------------------------
    def get_version(self) -> str:
        return __version__

    def path_exists(self, path: str) -> bool:
        return Path(path).exists()

    def hash_file_path(self, path: str) -> dict:
        """Hash one native file without invoking the demo exporter."""
        try:
            source = Path(path)
            if not source.is_file():
                return {"ok": False, "error": "文件不存在"}
            return {"ok": True, "sha256": updater.sha256_file(source)}
        except Exception as exc:  # noqa: BLE001 - surface bridge errors to the UI
            return {"ok": False, "error": str(exc)}

    def watch_demo(self, path: str, tick: int | None = None) -> dict:
        """Launch CS2 and load a local .dem."""
        return launch_demo(Path(path), tick)

    # --- .dem import ----------------------------------------------------
    def pick_dems(self) -> list[str]:
        """Open a native file dialog and return chosen .dem / .zip paths."""
        import webview

        try:
            # 过滤器标签只能含字母数字与空格（pywebview Windows 端用
            # ``([\w ]+)`` 正则校验，'/' 等符号会直接抛
            # "... is not a valid file filter"）。
            result = self._window.create_file_dialog(
                webview.FileDialog.OPEN,
                allow_multiple=True,
                file_types=("CS2 Demo (*.dem;*.zip)", "All files (*.*)"),
            )
        except Exception as primary:  # noqa: BLE001 - native dialog fallback retains diagnostics
            log_failure(log, primary, "selection.dialog.filtered")
            # 过滤器不受支持时仍允许现有无过滤 fallback，但保留首次异常。
            try:
                result = self._window.create_file_dialog(
                    webview.FileDialog.OPEN, allow_multiple=True
                )
            except Exception as secondary:  # keep both failures
                log_failure(log, secondary, "selection.dialog.fallback")
                raise RuntimeError(
                    "FILE_DIALOG_FAILED：文件选择器及兼容模式均失败，请重试"
                ) from secondary
            log.info(
                "selection stage=selection.dialog.fallback outcome=%s",
                "selected" if result else "cancelled",
            )
        paths = list(result or [])
        log.info(
            "selection stage=selection.dialog code=%s count=%d",
            "FILE_SELECTION_SELECTED" if paths else "FILE_SELECTION_CANCELLED",
            len(paths),
        )
        return paths

    # --- event packages ------------------------------------------------
    def event_package_pick(self) -> dict:
        """Pick an event archive and keep it native; JS never receives the outer ZIP."""
        import webview

        result = self._window.create_file_dialog(
            webview.FileDialog.OPEN,
            allow_multiple=False,
            file_types=("DAK Event Package (*.zip)", "All files (*.*)"),
        )
        if not result:
            return {"ok": False, "cancelled": True}
        return self.event_package_open(str(result[0]))

    def _cleanup_stale_event_sessions(self, max_age_seconds: int = 3600) -> None:
        cutoff = time.monotonic() - max_age_seconds
        for session_id, session in list(self._event_sessions.items()):
            if session["touched"] < cutoff:
                self.event_package_close(session_id)

    def event_package_open(self, path: str, cleanup_source: bool = False) -> dict:
        self._cleanup_stale_event_sessions()
        source = Path(path)
        try:
            with zipfile.ZipFile(source) as archive:
                package = json.loads(archive.read("event-package.json"))
                maps = [
                    {"name": info.filename, "size": info.file_size}
                    for info in archive.infolist()
                    if not info.is_dir()
                    and info.filename.lower().startswith("maps/")
                    and info.filename.lower().endswith(".zip")
                ]
        except (OSError, KeyError, ValueError, zipfile.BadZipFile, json.JSONDecodeError) as exc:
            return {"ok": False, "error": f"赛事资源包无效：{exc}"}
        session_id = uuid.uuid4().hex
        temp = Path(tempfile.mkdtemp(prefix="dak-event-import-"))
        self._event_sessions[session_id] = {
            "source": source,
            "temp": temp,
            "members": {item["name"] for item in maps},
            "lock": threading.Lock(),
            "touched": time.monotonic(),
            "cleanup_source": cleanup_source,
        }
        return {"ok": True, "sessionId": session_id, "eventPackage": package, "maps": maps}

    def event_package_map_chunk(self, session_id: str, member: str, offset: int, size: int) -> dict:
        """Extract one inner demo ZIP at a time and return bounded base64 chunks."""
        session = self._event_sessions.get(session_id)
        if session is None or member not in session["members"]:
            return {"ok": False, "error": "赛事导入会话或地图资源不存在"}
        session["touched"] = time.monotonic()
        target = session["temp"] / f"{uuid.uuid5(uuid.NAMESPACE_URL, member).hex}.zip"
        with session["lock"]:
            if offset == 0:
                try:
                    archive = zipfile.ZipFile(session["source"])
                    src = archive.open(member)
                    dst = target.open("wb")
                    with archive, src, dst:
                        shutil.copyfileobj(src, dst, length=1024 * 1024)
                except (OSError, zipfile.BadZipFile, KeyError) as exc:
                    return {"ok": False, "error": str(exc)}
            try:
                with target.open("rb") as handle:
                    handle.seek(max(0, int(offset)))
                    data = handle.read(max(1, min(int(size), 1024 * 1024)))
                    done = handle.tell() >= target.stat().st_size
                if done:
                    target.unlink(missing_ok=True)
                return {"ok": True, "data": base64.b64encode(data).decode("ascii"), "done": done}
            except OSError as exc:
                return {"ok": False, "error": str(exc)}

    def event_package_close(self, session_id: str) -> None:
        session = self._event_sessions.pop(session_id, None)
        if session:
            shutil.rmtree(session["temp"], ignore_errors=True)
            if session.get("cleanup_source"):
                session["source"].unlink(missing_ok=True)

    def event_download_start(self, urls: list[str], sha256: str, size: int, slug: str) -> dict:
        job = _UpdateJob(list(urls), sha256, int(size), f"{_sanitize(slug)}.zip")
        self._event_download_jobs[job.id] = job
        threading.Thread(target=self._run_event_download, args=(job,), daemon=True).start()
        return {"jobId": job.id}

    def _run_event_download(self, job: _UpdateJob) -> None:
        directory = self._cache_dir() / "events"
        directory.mkdir(parents=True, exist_ok=True)
        partial = directory / f"{job.id}.part"
        destination = directory / f"{job.id}.zip"
        try:

            def on_progress(received: int) -> None:
                if getattr(job, "cancelled", False):
                    raise RuntimeError("用户已取消赛事下载")
                job.received = received

            updater.download_with_fallback(
                job.urls,
                partial,
                expected_sha256=job.sha256,
                expected_size=job.size or None,
                on_progress=on_progress,
                on_mirror=lambda index, _url: setattr(job, "stage", f"下载中（镜像 {index + 1}）"),
            )
            if getattr(job, "cancelled", False):
                raise RuntimeError("用户已取消赛事下载")
            partial.replace(destination)
            job.staged_path = destination
            job.state = "ready"
            job.stage = "下载完成"
        except Exception as exc:  # noqa: BLE001 - surfaced through status polling
            job.state = "error"
            job.error = str(exc)
            partial.unlink(missing_ok=True)
            destination.unlink(missing_ok=True)

    def event_download_status(self, job_id: str) -> dict:
        job = self._event_download_jobs.get(job_id)
        return (
            job.status()
            if job
            else {
                "jobId": job_id,
                "state": "error",
                "error": "未知下载任务",
                "progress": 0,
            }
        )

    def event_download_open(self, job_id: str) -> dict:
        job = self._event_download_jobs.pop(job_id, None)
        if job is None or job.state != "ready" or job.staged_path is None:
            return {"ok": False, "error": "赛事资源尚未下载完成"}
        return self.event_package_open(str(job.staged_path), cleanup_source=True)

    def event_download_cancel(self, job_id: str) -> None:
        job = self._event_download_jobs.pop(job_id, None)
        if job:
            job.cancelled = True
            if job.staged_path:
                job.staged_path.unlink(missing_ok=True)

    def event_maker_start(self) -> dict:
        session_id = uuid.uuid4().hex
        directory = Path(tempfile.mkdtemp(prefix="dak-event-maker-"))
        self._event_maker_sessions[session_id] = directory
        return {"sessionId": session_id}

    def event_maker_cleanup(self, session_id: str) -> None:
        directory = self._event_maker_sessions.pop(session_id, None)
        if directory:
            shutil.rmtree(directory, ignore_errors=True)

    def event_resource_prepare(self, session_id: str, path: str) -> dict:
        """Prepare one source demo on disk for the maker without a JS byte round-trip."""
        source = Path(path)
        output_dir = self._event_maker_sessions.get(session_id)
        if output_dir is None:
            return {"ok": False, "error": "赛事制作会话不存在或已释放"}
        try:
            if source.suffix.lower() == ".zip":
                output = output_dir / f"{uuid.uuid4().hex}-{source.name}"
                shutil.copy2(source, output)
            else:
                tmp_output = output_dir / f"{uuid.uuid4().hex}.zip"
                with self._track_sync_export():
                    match_meta = export_dem_to_zip(
                        source,
                        tmp_output,
                        research=True,
                        compress_level=3,
                        cancel_event=self._cancel_event,
                    )
                output = output_dir / f"{uuid.uuid4().hex}-{_build_zip_name(source, match_meta)}"
                tmp_output.replace(output)
            with zipfile.ZipFile(output) as archive:
                match = json.loads(archive.read("match.json"))
            digest = updater.sha256_file(output)
            return {
                "ok": True,
                "path": str(output),
                "fileName": output.name.split("-", 1)[-1],
                "sha256": digest,
                "occurredAt": datetime.fromtimestamp(source.stat().st_mtime)
                .astimezone()
                .isoformat(),
                "mapName": match["mapName"],
                "teamAName": match["teamA"]["name"],
                "teamBName": match["teamB"]["name"],
                "scoreA": match["teamA"]["score"],
                "scoreB": match["teamB"]["score"],
            }
        except Exception as exc:  # noqa: BLE001 - surfaced to the maker UI
            return {"ok": False, "error": str(exc)}

    def event_package_write(
        self, session_id: str, package: dict, resources: list[dict], suggested_name: str
    ) -> dict:
        """Write the final archive incrementally from native resource paths."""
        import webview

        session_dir = self._event_maker_sessions.get(session_id)
        if session_dir is None:
            return {"ok": False, "error": "赛事制作会话不存在或已释放"}
        allowed = session_dir.resolve()
        if any(Path(item["path"]).resolve().parent != allowed for item in resources):
            return {"ok": False, "error": "赛事资源不属于当前制作会话"}

        result = self._window.create_file_dialog(
            webview.FileDialog.SAVE,
            save_filename=suggested_name,
            file_types=("DAK Event Package (*.zip)",),
        )
        if not result:
            return {"ok": False, "cancelled": True}
        destination = Path(result if isinstance(result, str) else result[0])
        if destination.suffix.lower() != ".zip":
            destination = destination.with_suffix(".zip")
        try:
            with zipfile.ZipFile(
                destination, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=3
            ) as archive:
                archive.writestr(
                    "event-package.json",
                    json.dumps(package, ensure_ascii=False, indent=2) + "\n",
                )
                for item in resources:
                    archive.write(Path(item["path"]), f"maps/{item['name']}")
            return {"ok": True, "path": str(destination)}
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}

    # --- async export jobs（0.3.0：避免长阻塞 bridge 调用与超大单条回传） ---
    def start_export_job(self, path: str) -> dict:
        """Start a background .dem→ZIP export; returns {jobId} immediately.

        Poll get_export_status(jobId); when state == "done" pull the ZIP with
        get_export_result_chunk. .zip files pass through without the exporter.
        """
        job = _ExportJob(path)
        self._jobs[job.id] = job
        log.info("export job %s start: %s", job.id, path)
        with self._export_threads_lock:
            if self._closed:
                raise RuntimeError("DAK Studio 正在关闭")
            thread = threading.Thread(target=self._run_export_job, args=(job,), daemon=True)
            self._export_threads.add(thread)
            thread.start()
        return {"jobId": job.id}

    def _run_export_job(self, job: _ExportJob) -> None:
        try:
            dem = Path(job.path)
            fd, raw_path = tempfile.mkstemp(prefix="dak-studio-export-", suffix=".zip")
            os.close(fd)
            staged_path = Path(raw_path)
            job.result_path = staged_path
            if dem.suffix.lower() == ".zip":
                job.stage = "读取 ZIP"
                shutil.copyfile(dem, staged_path)
                job.file_name = dem.name
            else:
                job.stage = "export.parse"

                def on_progress(stage: str, frac: float) -> None:
                    job.stage = stage
                    job.progress = frac
                    log.info("export job %s %s %.0f%%", job.id, stage, frac * 100)

                match_meta = export_dem_to_zip(
                    dem,
                    staged_path,
                    research=True,
                    compress_level=3,
                    progress=on_progress,
                    cancel_event=self._cancel_event,
                )
                job.file_name = _build_zip_name(dem, match_meta)
            job.result_size = staged_path.stat().st_size
            job.progress = 1.0
            job.state = "done"
            job.stage = "完成"
            log.info(
                "export job %s done: %s (%.1fs, %d bytes)",
                job.id,
                job.file_name,
                time.monotonic() - job.started,
                job.result_size,
            )
        except Exception as exc:
            job.diagnostic = safe_exception(exc, job.stage)
            job.error = job.diagnostic["message"]
            job.state = "error"
            log.error(
                "export job %s failed: %s", job.id, json.dumps(job.diagnostic, ensure_ascii=False)
            )
            log_failure(log, exc, job.stage)
            if job.result_path is not None:
                try:
                    job.result_path.unlink(missing_ok=True)
                except OSError as cleanup_exc:
                    log_failure(log, cleanup_exc, "export.cleanup")
                finally:
                    job.result_path = None
                    job.result_size = 0
        finally:
            current = threading.current_thread()
            with self._export_threads_lock:
                self._export_threads.discard(current)

    def get_export_status(self, job_id: str) -> dict:
        job = self._jobs.get(job_id)
        if job is None:
            return {
                "id": job_id,
                "state": "error",
                "code": "EXPORT_JOB_NOT_FOUND",
                "error": "未知任务",
                "stage": "",
                "progress": 0,
                "elapsedSeconds": 0,
                "fileName": None,
                "resultSize": 0,
            }
        return job.status()

    def get_export_result_chunk(self, job_id: str, offset: int, size: int) -> dict:
        """Return raw ZIP bytes [offset, offset+size) as bounded base64.

        ``offset`` and ``size`` are byte offsets; the temporary result file and
        its job record are removed after the final chunk is read.
        """
        job = self._jobs.get(job_id)
        if job is None or job.result_path is None or job.state != "done":
            return {"ok": False, "error": "任务结果不存在"}
        if offset < 0 or offset > job.result_size or size <= 0:
            return {"ok": False, "error": "无效的结果分块范围"}
        try:
            with job.result_path.open("rb") as result:
                result.seek(offset)
                data = result.read(min(size, MAX_EXPORT_RESULT_CHUNK_SIZE))
        except OSError as exc:
            return {"ok": False, "error": f"读取任务结果失败：{exc}"}
        if not data and offset < job.result_size:
            return {"ok": False, "error": "任务结果分块为空"}
        done = offset + len(data) >= job.result_size
        chunk = base64.b64encode(data).decode("ascii")
        if done:
            self._jobs.pop(job_id, None)
            job.result_path.unlink(missing_ok=True)
        return {"ok": True, "data": chunk, "done": done}

    def export_dem_path(self, path: str) -> dict:
        """Export one .dem to a v3 ZIP and return its bytes base64-encoded.

        Returns {ok, fileName, dataBase64} or {ok: False, error}.
        ZIP stays small (columnar replay), so the base64 bridge transfer is cheap;
        the temp dir is removed afterwards either way.
        """
        dem = Path(path)
        # 原生对话框也允许直接选 v3 ZIP：不经 exporter，原样回传字节。
        if dem.suffix.lower() == ".zip":
            try:
                return {
                    "ok": True,
                    "fileName": dem.name,
                    "dataBase64": base64.b64encode(dem.read_bytes()).decode("ascii"),
                }
            except OSError as exc:
                return {"ok": False, "error": str(exc)}
        tmp_dir = Path(tempfile.mkdtemp(prefix="cs2dak-studio-path-"))
        try:
            out_zip = tmp_dir / "out.zip"
            with self._track_sync_export():
                match_meta = export_dem_to_zip(
                    dem, out_zip, research=True, compress_level=3, cancel_event=self._cancel_event
                )
            return {
                "ok": True,
                "fileName": _build_zip_name(dem, match_meta),
                "dataBase64": base64.b64encode(out_zip.read_bytes()).decode("ascii"),
            }
        except Exception as exc:  # noqa: BLE001 - surface parse failures to the UI
            return {"ok": False, "error": str(exc)}
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def export_dem_bytes(self, name: str, data_b64: str) -> dict:
        """Export .dem raw bytes (base64) to a v3 ZIP.

        Used by the frontend when drag-and-drop cannot provide a filesystem path
        (e.g. Windows pywebview). Writes the bytes to a temp file, runs the
        exporter, and returns the ZIP the same way export_dem_path does.
        """
        tmp_dir = Path(tempfile.mkdtemp(prefix="cs2dak-studio-"))
        try:
            dem_path = tmp_dir / name
            dem_path.write_bytes(base64.b64decode(data_b64))
            out_zip = tmp_dir / "out.zip"
            with self._track_sync_export():
                match_meta = export_dem_to_zip(
                    dem_path,
                    out_zip,
                    research=True,
                    compress_level=3,
                    cancel_event=self._cancel_event,
                )
            return {
                "ok": True,
                "fileName": _build_zip_name(dem_path, match_meta),
                "dataBase64": base64.b64encode(out_zip.read_bytes()).decode("ascii"),
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def get_drop_path(self, filename: str) -> str | None:
        """Resolve the native filesystem path for a file dropped onto the webview.

        When the frontend uses standard browser drop events (React onDrop),
        pywebview's DOM event system doesn't inject ``pywebviewFullPath``.
        This method lets the caller look up the path from ``_dnd_state``,
        which is populated by ``performDragOperation_`` on every external
        drop (Finder / Explorer → WKWebView / Edge Chromium).

        Returns the absolute path if found, or ``None`` if the file wasn't
        dropped in the current operation (e.g. selected via <input type="file">).
        """
        from webview.dom import _dnd_state

        for item in _dnd_state["paths"]:
            if urllib.parse.unquote(item[0]) == filename:
                _dnd_state["paths"].remove(item)
                return urllib.parse.unquote(item[1])
        return None

    # --- in-app update（Windows 一键更新；macOS/dev 不暴露 apply 的真实替换）-----
    def update_start(self, urls: list[str], sha256: str, size: int, name: str) -> dict:
        """Start a background download for an update asset; returns {jobId}.

        Poll update_status(jobId); when state == "ready" call update_apply.
        """
        job = _UpdateJob(list(urls), sha256, int(size), name)
        self._update_jobs[job.id] = job
        log.info("update job %s start: %s (%d bytes, %d mirrors)", job.id, name, size, len(urls))
        threading.Thread(target=self._run_update_job, args=(job,), daemon=True).start()
        return {"jobId": job.id}

    def _run_update_job(self, job: _UpdateJob) -> None:
        dest = updater.updates_dir(self._updates_dir()) / job.name

        def on_progress(received: int) -> None:
            job.received = received
            if job.size and received >= job.size:
                job.state = "verifying"
                job.stage = "校验中"

        def on_mirror(index: int, _url: str) -> None:
            job.received = 0
            job.state = "downloading"
            job.stage = f"下载中（镜像 {index + 1}）"

        try:
            updater.download_with_fallback(
                job.urls,
                dest,
                expected_sha256=job.sha256,
                expected_size=job.size or None,
                on_progress=on_progress,
                on_mirror=on_mirror,
            )
            job.staged_path = dest
            job.state = "ready"
            job.stage = "已就绪"
            log.info("update job %s ready: %s", job.id, dest)
        except Exception as exc:  # noqa: BLE001 - surface to UI
            job.state = "error"
            job.error = str(exc)
            log.exception("update job %s failed", job.id)

    def update_status(self, job_id: str) -> dict:
        job = self._update_jobs.get(job_id)
        if job is None:
            return {
                "jobId": job_id,
                "state": "error",
                "stage": "",
                "progress": 0,
                "error": "未知任务",
                "receivedBytes": 0,
            }
        return job.status()

    def update_apply(self, job_id: str) -> dict:
        """Extract + launch the relaunch script, then quit so it can swap dirs.

        Windows only. On success the app restarts and this call may not return.
        """
        job = self._update_jobs.get(job_id)
        if job is None or job.staged_path is None or job.state != "ready":
            return {"ok": False, "error": "更新包尚未就绪"}
        if sys.platform != "win32":
            return {"ok": False, "error": "应用内替换目前只支持 Windows"}
        install_dir = updater.current_install_dir()
        try:
            relative_userdata = self._userdata.resolve(strict=False).relative_to(
                install_dir.resolve(strict=False)
            )
        except ValueError:
            relative_userdata = None
        if relative_userdata is not None and (
            not relative_userdata.parts
            or relative_userdata.parts[0].lower() not in updater.PERSISTENT_INSTALL_DIRS
        ):
            return {
                "ok": False,
                "error": "安装目录内的自定义资料位置需使用安装器升级；请关闭 Studio，保留旧目录并备份原 SQLite 和 Demo ZIP",
            }
        try:
            job.state = "applying"
            # apply_windows_update 自行在 install_dir.parent 下创建 staging 目录，
            # 不再使用安装目录内部暂存（否则 bat 第一步 move 后路径失效）
            updater.apply_windows_update(
                job.staged_path,
                updater.current_install_dir(),
                updater.current_exe_name(),
                updater.current_pid(),
            )
        except Exception as exc:  # noqa: BLE001
            job.state = "error"
            job.error = str(exc)
            log.exception("update apply %s failed", job_id)
            return {"ok": False, "error": str(exc)}

        # 先返回 bridge，再销毁窗口并强制退出进程，交给接力脚本接管。
        def _quit() -> None:
            time.sleep(0.6)
            try:
                if self._window is not None:
                    self._window.destroy()
            except Exception:  # noqa: BLE001
                pass
            finally:
                os._exit(0)

        threading.Thread(target=_quit, daemon=True).start()
        return {"ok": True}

    def update_apply_runtime_safe(self, job_id: str) -> dict:
        """Native capability for the checked persistent-directory relay.

        Older runtimes do not expose this method, including those running a newer
        web overlay. Keep update_apply for old frontend compatibility after a safe
        manual installation; both methods execute the checked relay in this runtime.
        """
        return self.update_apply(job_id)

    def update_apply_web(self, job_id: str, version: str) -> dict:
        """Install a frontend-only update into cache/studio-web.

        The zip is a complete Vite dist directory. The static server checks this
        overlay before the bundled studio_web, so a page reload is enough.
        """
        job = self._update_jobs.get(job_id)
        if job is None or job.staged_path is None or job.state != "ready":
            return {"ok": False, "error": "更新包尚未就绪"}
        if _version_tuple(version) < _version_tuple(__version__):
            return {"ok": False, "error": "前端增量包版本低于当前运行时"}
        target = self._web_overlay_dir()
        stage = self._cache_dir() / f".studio-web-{int(time.time())}"
        try:
            if stage.exists():
                shutil.rmtree(stage)
            stage.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(job.staged_path) as zf:
                zf.extractall(stage)
            root = stage
            if not (root / "index.html").is_file():
                dirs = [p for p in stage.iterdir() if p.is_dir() and (p / "index.html").is_file()]
                if len(dirs) == 1:
                    root = dirs[0]
                else:
                    raise RuntimeError("增量包内未找到 index.html")
            (root / "version.json").write_text(
                json.dumps(
                    {"version": version, "installedAt": datetime.now(timezone.utc).isoformat()},
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            backup = self._cache_dir() / ".studio-web-old"
            if backup.exists():
                shutil.rmtree(backup)
            if target.exists():
                target.replace(backup)
            root.replace(target)
            _StudioStaticHandler.overlay_web = target
            shutil.rmtree(stage, ignore_errors=True)
            shutil.rmtree(backup, ignore_errors=True)
            return {"ok": True}
        except Exception as exc:  # noqa: BLE001
            shutil.rmtree(stage, ignore_errors=True)
            log.exception("web update apply %s failed", job_id)
            return {"ok": False, "error": str(exc)}

    # --- update check bridge（服务端拉 manifest，消除 webview CORS 问题）---
    def check_update(self, channel: str = "stable") -> dict | None:
        """通过服务端 HTTP（无 CORS）拉取更新 manifest。

        前端直接消费返回的 { version, notes, publishedAt, assets }。
        仅当远端版本 > 当前版本时返回；无更新 / 网络不可达返回 None。
        notes 由发版 CI 的 --notes-file 注入 manifest（见 release.yml），
        旧 release 不返回 notes 时前端退而显示「查看 GitHub Release」。
        """
        from cs2dak import __version__ as local_ver

        effective_ver = local_ver
        web_version_path = self._web_overlay_dir() / "version.json"
        try:
            web_version = json.loads(web_version_path.read_text(encoding="utf-8")).get("version")
            if isinstance(web_version, str) and _version_tuple(web_version) > _version_tuple(
                effective_ver
            ):
                effective_ver = web_version
        except Exception:
            pass
        local_ver_t = _version_tuple(effective_ver)
        urls = _BETA_MANIFEST_URLS if channel == "beta" else _MANIFEST_URLS
        for url in urls:
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "DAK-Studio-Updater"})
                with urllib.request.urlopen(req, timeout=_MANIFEST_TIMEOUT_S) as resp:  # noqa: S310 - https
                    data = json.loads(resp.read().decode("utf-8"))
                if not isinstance(data, dict):
                    continue
                ver = (data.get("version") or "").lstrip("v")
                if not ver or _version_tuple(ver) <= local_ver_t:
                    continue
                return data
            except Exception:  # noqa: BLE001 - 网络失败静默降级
                continue
        return None

    # --- bundled-events 资产管理（本地预装赛事包发现）--------------------------
    def events_manifest(self) -> dict | None:
        """通过桌面桥拉取 R2 在线赛事清单，避免 WebView 直接 fetch 的 CORS/代理问题。"""
        try:
            req = urllib.request.Request(
                EVENTS_MANIFEST_URL, headers={"User-Agent": "DAK-Studio-Events"}
            )
            with urllib.request.urlopen(req, timeout=EVENTS_MANIFEST_TIMEOUT_S) as resp:  # noqa: S310 - https
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001 - online gallery is best-effort
            log.warning("读取在线赛事清单失败：%s", exc)
            return None

    def _bundled_events_manifest_path(self) -> Path:
        return self._bundled_events_dir() / "manifest.json"

    def bundled_events_manifest(self) -> dict | None:
        """返回 assets/bundled-events/manifest.json 内容。

        manifest 是唯一真相源——不存在则返回 None，不做动态扫描。
        """
        path = self._bundled_events_manifest_path()
        if not path.is_file():
            return None
        try:
            return json.loads(path.read_text("utf-8"))
        except Exception as exc:  # noqa: BLE001
            log.warning("读取 bundled-events manifest 失败：%s", exc)
            return None

    def bundled_events_list(self) -> list[dict]:
        """已安装的 bundled events 列表 [{slug, name, size}]。"""
        m = self.bundled_events_manifest()
        if not m or not isinstance(m.get("events"), list):
            return []
        return [
            {"slug": e["slug"], "name": e.get("name", e["slug"]), "size": e.get("size", 0)}
            for e in m["events"]
        ]

    # --- asset health check（启动完整性校验 + 修复）----------------------------
    _INSTALL_MANIFEST_URLS = [
        "https://dakupdate.starfie1d.top/releases/install-manifest.json",
    ]

    _cached_remote_manifest: dict | None = None  # 类级缓存，启动期间只拉一次
    _manifest_source: str = "none"  # "local" | "remote" | "none"

    def _install_manifest(self) -> dict | None:
        """读取 assets/install-manifest.json；不存在时尝试从 R2 拉取。

        这样老用户 auto-update 到 0.7.0（无本地 manifest）也能通过
        health check 发现可安装的官方资产列表并完成修复。
        同时记录 _manifest_source 供 check_assets 返回。
        """
        path = self._install_manifest_path()
        if path.is_file():
            try:
                self._manifest_source = "local"
                return json.loads(path.read_text("utf-8"))
            except Exception as exc:  # noqa: BLE001
                log.warning("读取 install-manifest 失败：%s", exc)

        # Fallback: 从 R2 拉取（缓存类级别，同一进程只拉一次）
        if self._cached_remote_manifest is not None:
            self._manifest_source = "remote"
            return self._cached_remote_manifest
        for url in self._INSTALL_MANIFEST_URLS:
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "DAK-Studio-HealthCheck"})
                with urllib.request.urlopen(req, timeout=15) as resp:  # noqa: S310
                    self._cached_remote_manifest = json.loads(resp.read().decode("utf-8"))
                    self._manifest_source = "remote"
                    log.info("从 R2 获取 install-manifest 成功")
                    return self._cached_remote_manifest
            except Exception as exc:  # noqa: BLE001
                log.debug("从 %s 获取 install-manifest 失败：%s", url, exc)
                continue
        self._manifest_source = "none"
        return None

    def check_assets(self, deep: bool = False) -> dict:
        """启动时校验预装资产完整性。

        deep=False（默认）：只检查存在 + 文件 size 匹配，不 hash。
        deep=True：逐文件 sha256 校验（用户点「修复安装」或「重新校验」时）。

        返回 {status, noManifest, checkedAt, assetSet, missingEvents[], missingTris[], canRepair}
        status: "ok" | "not_installed" | "incomplete" | "corrupt"
        """
        manifest = self._install_manifest()
        # 完整列表（非仅缺失项），供前端显示 "2/2"、"7/7"
        full_events = [e.get("slug") for e in manifest.get("bundledEvents", [])] if manifest else []
        full_tris = list((manifest.get("requiredTris") or {}).keys()) if manifest else []
        result: dict = {
            "status": "ok",
            "noManifest": manifest is None,
            "manifestSource": self._manifest_source,  # "local" | "remote" | "none"
            "checkedAt": datetime.now(timezone.utc).isoformat(),
            "assetSet": manifest.get("assetSet") if manifest else None,
            "bundledEventSlugs": full_events,
            "requiredTriMaps": full_tris,
            "missingEvents": [],
            "missingTris": [],
            "canRepair": True,
        }
        if manifest is None:
            result["status"] = "not_installed"
            result["canRepair"] = False  # R2 不可达，无法修复
            return result

        bundled_dir = self._bundled_events_dir()
        for event in manifest.get("bundledEvents", []):
            slug = event.get("slug", "")
            name = event.get("name", slug)
            fpath = bundled_dir / f"{slug}.zip"
            expected_size = event.get("size")
            expected_sha256 = event.get("sha256")

            if not fpath.is_file():
                result["missingEvents"].append({"slug": slug, "name": name, "reason": "missing"})
                continue
            actual_size = fpath.stat().st_size
            if expected_size is not None and actual_size != expected_size:
                result["missingEvents"].append(
                    {"slug": slug, "name": name, "reason": "size_mismatch"}
                )
                continue
            if deep and expected_sha256:
                try:
                    if updater.sha256_file(fpath) != expected_sha256:
                        result["missingEvents"].append(
                            {"slug": slug, "name": name, "reason": "hash_mismatch"}
                        )
                except Exception:  # noqa: BLE001
                    result["missingEvents"].append(
                        {"slug": slug, "name": name, "reason": "hash_mismatch"}
                    )

        tris_dir = self._assets_dir() / "tris"
        for map_name, entry in (manifest.get("requiredTris", {}) or {}).items():
            fpath = tris_dir / entry.get("name", f"{map_name}.tri")
            expected_size = entry.get("size")
            expected_sha256 = entry.get("sha256")
            required_by = entry.get("requiredBy", [])

            if not fpath.is_file():
                result["missingTris"].append(
                    {"mapName": map_name, "requiredBy": required_by, "reason": "missing"}
                )
                continue
            actual_size = fpath.stat().st_size
            if expected_size is not None and actual_size != expected_size:
                result["missingTris"].append(
                    {"mapName": map_name, "requiredBy": required_by, "reason": "size_mismatch"}
                )
                continue
            if deep and expected_sha256:
                try:
                    if updater.sha256_file(fpath) != expected_sha256:
                        result["missingTris"].append(
                            {
                                "mapName": map_name,
                                "requiredBy": required_by,
                                "reason": "hash_mismatch",
                            }
                        )
                except Exception:  # noqa: BLE001
                    result["missingTris"].append(
                        {"mapName": map_name, "requiredBy": required_by, "reason": "hash_mismatch"}
                    )

        has_missing = len(result["missingEvents"]) > 0 or len(result["missingTris"]) > 0
        if deep and has_missing:
            # 仅在 deep 模式可判定 corrupt——缺文件但 size 对的极端情况
            result["status"] = "corrupt"
        elif has_missing:
            result["status"] = "incomplete"
        else:
            result["status"] = "ok"

        return result

    # repair_assets 内部 job 跟踪
    _repair_jobs: dict[str, dict] = {}
    _repair_jobs_lock = threading.Lock()

    def repair_assets(self, items: list[dict]) -> str:
        """批量修复缺失资产（下载 + sha256 校验）。

        items: [{type: "event", slug: "..."} | {type: "tri", mapName: "..."}]
        返回 jobId，前端通过 asset_repair_status 轮询进度。
        """
        import uuid

        job_id = uuid.uuid4().hex[:12]
        manifest = self._install_manifest()
        if not manifest:
            return job_id  # 无 manifest 无法修复

        job = {"state": "starting", "progress": 0, "current": 0, "total": len(items), "errors": []}
        with self._repair_jobs_lock:
            self._repair_jobs[job_id] = job

        def run():
            bundled_dir = self._bundled_events_dir()
            bundled_dir.mkdir(parents=True, exist_ok=True)
            tris_dir = self._assets_dir() / "tris"
            tris_dir.mkdir(parents=True, exist_ok=True)

            for i, item in enumerate(items):
                job["state"] = "downloading"
                job["current"] = i
                job["progress"] = round(i / max(len(items), 1), 3) if items else 1.0
                try:
                    if item.get("type") == "event":
                        slug = item["slug"]
                        evt = next(
                            (e for e in manifest.get("bundledEvents", []) if e.get("slug") == slug),
                            None,
                        )
                        if not evt:
                            job["errors"].append(f"{slug}: manifest 中未找到")
                            continue
                        dest = bundled_dir / f"{slug}.zip"
                        updater.download_with_fallback(
                            list(evt.get("urls", [])),
                            dest,
                            expected_sha256=evt.get("sha256"),
                            expected_size=evt.get("size"),
                        )
                    elif item.get("type") == "tri":
                        map_name = item["mapName"]
                        entry = (manifest.get("requiredTris") or {}).get(map_name)
                        if not entry:
                            job["errors"].append(f"{map_name}: manifest 中未找到")
                            continue
                        dest = tris_dir / entry.get("name", f"{map_name}.tri")
                        updater.download_with_fallback(
                            list(entry.get("urls", [])),
                            dest,
                            expected_sha256=entry.get("sha256"),
                            expected_size=entry.get("size"),
                        )
                except Exception as exc:  # noqa: BLE001
                    job["errors"].append(f"{item}: {exc}")

            # 总是写 install-manifest（修复后下次启动不再依赖 R2）
            try:
                dest = self._install_manifest_path()
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")
            except Exception as exc:  # noqa: BLE001
                log.warning("写入 install-manifest 失败：%s", exc)
            # bundled-events manifest 记录当前已安装的官方赛事，避免局部修复覆盖掉旧条目。
            try:
                be_manifest = bundled_dir / "manifest.json"
                installed_events = [
                    e
                    for e in manifest.get("bundledEvents", [])
                    if (bundled_dir / f"{e.get('slug')}.zip").is_file()
                ]
                be_data = {
                    "version": "cs2-demo-analysis-kit/events-manifest-1.0",
                    "events": installed_events,
                }
                if be_data["events"]:
                    be_manifest.write_text(
                        json.dumps(be_data, ensure_ascii=False, indent=2), "utf-8"
                    )
            except Exception as exc:  # noqa: BLE001
                log.warning("写入 bundled-events manifest 失败：%s", exc)

            job["progress"] = 1.0
            job["current"] = len(items)
            job["state"] = "done" if not job["errors"] else "error"

        threading.Thread(target=run, name=f"repair-{job_id}", daemon=True).start()
        return job_id

    def asset_repair_status(self, job_id: str) -> dict | None:
        """查询修复 job 状态。返回 {state, progress, current, total, errors} 或 None。"""
        with self._repair_jobs_lock:
            return self._repair_jobs.get(job_id)

    # --- .tri 资产管理（外置 overlay + 按需下载）-----------------------------
    def _tri_overlay_dir(self) -> Path:
        path = self._assets_dir() / "tris"
        path.mkdir(parents=True, exist_ok=True)
        return path

    def tri_dir(self) -> str:
        """assets 下的 .tri overlay 目录（供 UI 显示/打开/手动放置资产）。"""
        return str(self._tri_overlay_dir())

    def tri_present(self) -> list[str]:
        """当前可用的地图 .tri（overlay + 内置去重），返回地图名（不含扩展名）。"""
        names: set[str] = set()
        for base in (self._tri_overlay_dir(), WEB_DIR / "tris"):
            if base.is_dir():
                names.update(p.stem for p in base.glob("*.tri"))
        return sorted(names)

    def tris_manifest(self) -> dict | None:
        """通过桌面桥拉取 .tri 清单，供资产页显示官方文件大小。"""
        return _StudioStaticHandler._tris_manifest_load()

    def tri_download(self, map_name: str, urls: list[str], sha256: str | None = None) -> dict:
        """按需下载某图 .tri 到 overlay（镜像失败转移 + 可选 sha256 校验）。

        资产托管 URL 由调用方/manifest 提供（本仓库不内置 .tri 源地址）。
        """
        dest = self._tri_overlay_dir() / f"{map_name}.tri"
        try:
            updater.download_with_fallback(list(urls), dest, expected_sha256=sha256)
            return {"ok": True, "path": str(dest)}
        except Exception as exc:  # noqa: BLE001 - surface to UI
            log.warning("tri_download %s failed: %s", map_name, exc)
            return {"ok": False, "error": str(exc)}

    def report_diagnostic(self, diagnostic: dict) -> dict:
        """Persist only the bounded, sanitized frontend diagnostic allowlist."""
        try:
            log.warning(
                "frontend diagnostic %s", json.dumps(safe_metadata(diagnostic), ensure_ascii=False)
            )
            return {"ok": True}
        except Exception:  # noqa: BLE001 - diagnostic reporting must not change task outcome
            return {"ok": False}

    def export_diagnostics(self) -> dict:
        """Save sanitized, bounded current and rotated logs via the native dialog."""
        try:
            import webview

            result = self._window.create_file_dialog(
                webview.FileDialog.SAVE,
                save_filename="dak-studio-diagnostics.log",
                file_types=("Log (*.log)",),
            )
            if not result:
                return {"ok": False, "cancelled": True}
            destination = Path(result if isinstance(result, str) else result[0])
            if not export_logs(log, destination, _logs_dir_for(self._userdata) / "studio.log"):
                return {"ok": False, "error": "没有可导出的诊断日志，请重启 Studio 后重试"}
            return {"ok": True, "path": str(destination)}
        except Exception as exc:  # noqa: BLE001 - native bridge boundary
            diagnostic = log_failure(log, exc, "diagnostics.export")
            return {"ok": False, "error": diagnostic["message"], "diagnostic": diagnostic}

    # --- Library 目录（用户可见数据目录：显示路径 / 在文件管理器打开）-------------
    def userdata_dir(self) -> str:
        """用户数据目录绝对路径（资料库 SQLite + 原始 ZIP + 备份）。"""
        return str(self._userdata)

    def open_userdata_dir(self) -> dict:
        """在系统文件管理器中打开用户数据目录，便于备份/排错。

        返回 {ok, path} 或 {ok: False, error}。浏览器/无桥环境不暴露此方法。
        """
        import subprocess

        self._userdata.mkdir(parents=True, exist_ok=True)
        target = str(self._userdata)
        try:
            if sys.platform == "win32":
                os.startfile(target)  # type: ignore[attr-defined]  # noqa: S606 - 打开本地目录
            elif sys.platform == "darwin":
                subprocess.Popen(["open", target])  # noqa: S603,S607
            else:
                subprocess.Popen(["xdg-open", target])  # noqa: S603,S607
            return {"ok": True, "path": target}
        except Exception as exc:  # noqa: BLE001 - surface to UI
            log.warning("open_userdata_dir failed: %s", exc)
            return {"ok": False, "error": str(exc)}


def _launch_studio(storage: Path) -> None:
    """gui-script entry point (see pyproject [project.gui-scripts])."""
    import webview

    # 强制在任意拖拽操作中捕获文件路径，即使前端使用标准浏览器
    # drop 事件（而非 pywebview DOM 事件系统）。默认为 0，只有
    # pywebview element.events.drop 注册监听器后才会计数；而我们
    # 使用 React onDrop，永远不会触发该计数。
    from webview.dom import _dnd_state

    _dnd_state["num_listeners"] = max(_dnd_state["num_listeners"], 1)

    api = StudioApi()
    if api._userdata.resolve() != storage.resolve():
        raise RuntimeError("资料库路径在启动期间发生变化，请重试")
    assets = _assets_dir_for(storage)
    cache = _cache_dir_for(storage)
    updates = _updates_dir_for(storage)
    log.info(
        "DAK Studio %s 启动，userdata=%s assets=%s cache=%s updates=%s",
        __version__,
        storage,
        assets,
        cache,
        updates,
    )

    index = WEB_DIR / "index.html"
    if not index.exists():
        raise SystemExit(
            "studio_web/ 构建产物缺失。先运行 scripts/package.sh，"
            "或手动：pnpm --filter @cs2dak/dak-studio build 后把 dist/ 拷到 "
            f"{WEB_DIR}"
        )

    # .tri overlay：assets/tris 优先于内置（外置资产管理）。
    overlay_tris = assets / "tris"
    overlay_tris.mkdir(parents=True, exist_ok=True)
    # bundled-events overlay：assets/bundled-events（installer 预装或 health check 修复）。
    overlay_bundled_events = assets / "bundled-events"
    overlay_bundled_events.mkdir(parents=True, exist_ok=True)
    overlay_web = cache / "studio-web"
    _server, index_url = _start_static_server(
        WEB_DIR,
        overlay_tris=overlay_tris,
        overlay_bundled_events=overlay_bundled_events,
        overlay_web=_valid_web_overlay(overlay_web),
    )
    window = webview.create_window(
        title=f"DAK Studio {__version__}",
        url=index_url,
        js_api=api,
        width=1440,
        height=920,
        min_size=(1024, 700),
    )
    api._window = window
    if hasattr(window, "events") and hasattr(window.events, "closed"):
        window.events.closed += lambda: api.close()
    # 自建 localhost 静态服务：pywebview 内置 server 会给静态文件写
    # no-cache/no-store，导致 .tri 与雷达图在切图时反复重拉。
    # private_mode=False：Windows Edge Chromium 默认隐私模式会把
    # IndexedDB 等数据存到临时目录，重启丢失；显式关掉后落盘到持久目录。
    try:
        webview.start(private_mode=False, storage_path=str(storage))
    finally:
        api.close()


def main() -> None:
    log_path: Path | None = None
    logging_ready = False
    try:
        storage = _studio_userdata()
        log_path = _setup_logging(_logs_dir_for(storage))
        logging_ready = True
        _launch_studio(storage)
    except (Exception, SystemExit) as exc:
        if not logging_ready:
            log_path = _setup_logging(Path(tempfile.gettempdir()) / "dak-studio-logs")
        diagnostic = log_failure(log, exc, "studio.startup")
        raise SystemExit(
            f"DAK Studio 启动失败：{diagnostic['message']}。"
            f"{diagnostic.get('guidance', '请重新安装完整桌面包；开发环境运行 uv sync --extra gui。')}"
            f"日志：{log_path if log_path else '文件日志不可写，请从终端启动并保存错误输出'}"
        ) from exc


if __name__ == "__main__":
    main()
