"""Studio's Windows-specific identity, storage handoff and trusted updater wiring."""

from __future__ import annotations

import sys
from pathlib import Path

from cs2dak import __version__
from cs2dak.update_verify import parse_studio_installer_manifest
from cs2dak.uploader_update import (
    UploaderUpdateCoordinator,
    detect_managed_install,
)

STUDIO_APP_ID = "{FCC65984-6FD6-4003-96FF-7029F2376C83}"
STUDIO_UNINSTALL_KEY = rf"Software\Microsoft\Windows\CurrentVersion\Uninstall\{STUDIO_APP_ID}_is1"
STUDIO_STORAGE_KEY = r"Software\Starfie1d1272\DAK Studio"
STUDIO_RELEASES = "https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/latest"
_MANIFEST_BASES = (
    "https://dakupdate.starfie1d.top/releases",
    f"{STUDIO_RELEASES}/download",
)
STUDIO_MANIFEST_PAIRS = tuple(
    (f"{base}/latest-v2.json", f"{base}/latest-v2.json.sig") for base in _MANIFEST_BASES
)


def _read_studio_install_record() -> tuple[str | None, str | None]:
    import winreg

    try:
        handle = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            STUDIO_UNINSTALL_KEY,
            0,
            winreg.KEY_READ | winreg.KEY_WOW64_64KEY,
        )
    except FileNotFoundError:
        return None, None
    with handle:
        app_path = winreg.QueryValueEx(handle, "Inno Setup: App Path")[0]
        version = winreg.QueryValueEx(handle, "DisplayVersion")[0]
        if not isinstance(app_path, str) or not Path(app_path).is_absolute():
            raise OSError("Invalid Studio installation path")
        if not isinstance(version, str) or not version:
            raise OSError("Invalid Studio installation version")
        return app_path, version


def studio_install_info(userdata: Path, *, channel: str | None = None):
    return detect_managed_install(
        userdata,
        channel=channel,
        registry_reader=_read_studio_install_record,
    )


def managed_userdata(default: Path, *, override: Path | None = None) -> Path | None:
    """Resolve only the matching Studio Inno registration, including a chosen legacy path."""
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return None
    info = studio_install_info(
        default, channel="stable"
    )  # RC installs also keep data outside runtime
    if info.reason == "registry_unavailable":
        raise ValueError("DAK Studio 安装记录无法读取或验证；请先修复安装，避免写入程序目录")
    if not info.managed or info.install_dir is None:
        return None

    if override is not None:
        selected = override.resolve()
    else:
        import winreg

        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                STUDIO_STORAGE_KEY,
                0,
                winreg.KEY_READ | winreg.KEY_WOW64_64KEY,
            ) as key:
                raw = winreg.QueryValueEx(key, "UserdataPath")[0]
        except FileNotFoundError:
            raw = None
        if raw is None:
            selected = default.resolve()
        else:
            if not isinstance(raw, str) or not Path(raw).is_absolute():
                raise ValueError("DAK Studio 安装的资料库路径无效，请保留原资料并修复安装")
            selected = Path(raw).resolve()
            if not selected.is_dir():
                raise ValueError("已选择的 DAK Studio 资料库不可用；请恢复原位置或修复安装")
    install_dir = info.install_dir.resolve()
    if (
        selected == install_dir
        or selected.is_relative_to(install_dir)
        or install_dir.is_relative_to(selected)
    ):
        raise ValueError("资料库和程序安装目录不能相互包含")
    return selected


def create_studio_updater(
    userdata: Path,
    updates_root: Path,
    *,
    is_idle,
    begin_drain,
    cancel_drain,
    request_exit,
) -> UploaderUpdateCoordinator:
    payload = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
    key_file = payload / "studio-update-public-key.txt"
    return UploaderUpdateCoordinator(
        userdata,
        current_version=__version__,
        public_key_b64=key_file.read_text("ascii").strip() if key_file.is_file() else "",
        manifest_pairs=STUDIO_MANIFEST_PAIRS,
        install_detector=lambda: studio_install_info(userdata),
        product="dak-studio",
        release_page=STUDIO_RELEASES,
        user_agent="DAK-Studio-Updater",
        parse_manifest=parse_studio_installer_manifest,
        updates_root=updates_root,
        is_idle=is_idle,
        begin_drain=begin_drain,
        cancel_drain=cancel_drain,
        request_exit=request_exit,
    )
