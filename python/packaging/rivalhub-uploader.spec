# Standalone RivalHub Demo Uploader (with signed Windows Inno Setup auto-update).
import sys
from pathlib import Path

from PyInstaller.utils.hooks import copy_metadata

IS_WIN = sys.platform.startswith("win")
ROOT = Path(SPECPATH).resolve()         # python/packaging/
SRC = (ROOT / ".." / "src").resolve()   # python/src/

datas = [(str(SRC / "cs2dak" / "cs2df-native.json"), "cs2dak")]
# 显式收集 rivalhub_uploader_web/，不依赖 collect_data_files 的包名解析。
# collect_data_files 在 uv sync 非 editable 安装时从 site-packages 解析包路径，
# 如果 wheel 没把 rivalhub_uploader_web/ 打进去（hatchling artifacts 依赖）就会缺文件。
rivalhub_uploader_web_dir = SRC / "cs2dak" / "rivalhub_uploader_web"
if rivalhub_uploader_web_dir.is_dir():
    for f in rivalhub_uploader_web_dir.rglob("*"):
        if f.is_file():
            dest = str(f.parent.relative_to(SRC / "cs2dak"))
            datas.append((str(f), dest))
else:
    raise SystemExit(
        f"rivalhub_uploader_web/ not found at {rivalhub_uploader_web_dir}. "
        "Run: pnpm --filter @cs2dak/rivalhub-uploader build && "
        "cp -R apps/rivalhub-uploader/dist python/src/cs2dak/rivalhub_uploader_web"
    )

cs2df_bin = ROOT / "bin" / ("cs2df.exe" if IS_WIN else "cs2df")
if not cs2df_bin.is_file():
    raise SystemExit(
        f"Native cs2df binary not found at {cs2df_bin}. "
        "Run: node scripts/fetch-cs2df-bin.mjs"
    )

for license_name in ("LICENSE", "THIRD-PARTY-LICENSES.txt"):
    license_file = ROOT / "bin" / license_name
    if not license_file.is_file():
        raise SystemExit(
            f"Native cs2df license file not found at {license_file}. "
            "Run: node scripts/fetch-cs2df-bin.mjs"
        )
    datas.append((str(license_file), "bin"))

binaries = [(str(cs2df_bin), "bin")]
hiddenimports = []

build_channel_file = ROOT / "build-channel.txt"
if build_channel_file.is_file():
    datas.append((str(build_channel_file), "."))

uploader_version_file = ROOT / "uploader-version.txt"
if uploader_version_file.is_file():
    datas.append((str(uploader_version_file), "."))

# Runtime version for diagnostic logs.
for package in (
    ("cs2dak", "pywebview", "cryptography")
    + (("pythonnet", "clr-loader") if IS_WIN else ())
):
    datas += copy_metadata(package)

a = Analysis(
    [str(SRC / "cs2dak" / "rivalhub_uploader.py")],
    pathex=[str(SRC)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["tkinter", "pytest"],
)
pyz = PYZ(a.pure)

if IS_WIN:
    exe = EXE(
        pyz,
        a.scripts,
        [],
        exclude_binaries=True,
        name="rivalhub-demo-uploader",
        console=False,
        icon=str(ROOT / "icon.ico"),
    )
    coll = COLLECT(exe, a.binaries, a.datas, name="rivalhub-demo-uploader")
else:
    exe = EXE(
        pyz,
        a.scripts,
        [],
        exclude_binaries=True,
        name="rivalhub-demo-uploader",
        console=False,
        icon=str(ROOT / "icon.icns"),
    )
    coll = COLLECT(exe, a.binaries, a.datas, name="rivalhub-demo-uploader")
    app = BUNDLE(
        coll,
        name="RivalHub Demo Uploader.app",
        icon=str(ROOT / "icon.icns"),
        bundle_identifier="dev.cs2dak.rivalhub-uploader",
    )
