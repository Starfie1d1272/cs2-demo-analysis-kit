# PyInstaller spec — DAK Studio 桌面应用（pywebview 壳 + 原生 cs2df）。Unsigned.
#
#   pnpm --filter @cs2dak/dak-studio build  （并把 dist/ 拷到 src/cs2dak/studio_web/）
#   node scripts/fetch-cs2df-bin.mjs
#   uv sync --extra gui --extra build
#   uv run pyinstaller packaging/cs2dak-studio.spec
#
# 一体化封装：pywebview 桌面壳、原生 cs2df 二进制与 Studio 前端（静态 SPA）打进同一个应用，
# 运行时不需要 Node —— 前端只是 pywebview 托管的构建产物，分析在浏览器引擎里跑。
# 推荐入口是 scripts/package.sh（会先构建前端与拉取原生 cs2df 再打包）。

import os
import sys
import tempfile
from pathlib import Path

# Native cs2df binary is staged by scripts/fetch-cs2df-bin.mjs before PyInstaller.

IS_WIN = sys.platform.startswith("win")
ROOT = Path(SPECPATH).resolve()         # python/packaging/
SRC = (ROOT / ".." / "src").resolve()   # python/src/

datas = [(str(SRC / "cs2dak" / "cs2df-native.json"), "cs2dak")]
if IS_WIN:
    marker_dir = Path(tempfile.mkdtemp(prefix="dak-studio-identity-"))
    stable = bool(os.environ.get("PACKAGE_RELEASE_TAG"))
    channel_path = marker_dir / "build-channel.txt"
    channel_path.write_text("stable" if stable else "candidate", encoding="ascii")
    datas.append((str(channel_path), "."))
    if stable:
        from cs2dak.update_verify import decode_ed25519_public_key

        public_key = os.environ.get("STUDIO_UPDATE_PUBLIC_KEY", "").strip()
        if not public_key:
            raise SystemExit("Missing STUDIO_UPDATE_PUBLIC_KEY; configure the independent Studio repository variable before stable release.")
        decode_ed25519_public_key(public_key)
        key_file = marker_dir / "studio-update-public-key.txt"
        key_file.write_text(public_key, encoding="ascii")
        datas.append((str(key_file), "."))

# 显式收集 studio_web/，不依赖 collect_data_files 的包名解析。
# collect_data_files 在 uv sync 非 editable 安装时从 site-packages 解析包路径，
# 如果 wheel 没把 studio_web/ 打进去（hatchling artifacts 依赖）就会缺文件。
studio_web_dir = SRC / "cs2dak" / "studio_web"
if studio_web_dir.is_dir():
    for f in studio_web_dir.rglob("*"):
        if f.is_file():
            dest = str(f.parent.relative_to(SRC / "cs2dak"))
            datas.append((str(f), dest))
else:
    raise SystemExit(
        f"studio_web/ not found at {studio_web_dir}. "
        "Run: pnpm --filter @cs2dak/dak-studio build && "
        "cp -R apps/dak-studio/dist python/src/cs2dak/studio_web"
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

# cs2dak 自身——studio.py 是入口点，但其内部惰性导入（updater 等）
# 不在模块顶层，PyInstaller 静态分析无法追踪，需显式声明。
hiddenimports += ["cs2dak.updater"]

a = Analysis(
    [str(SRC / "cs2dak" / "studio.py")],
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
        name="dak-studio",
        console=False,
        icon=str(ROOT / "icon.ico"),
    )
    coll = COLLECT(exe, a.binaries, a.datas, name="dak-studio")
else:
    exe = EXE(
        pyz,
        a.scripts,
        [],
        exclude_binaries=True,
        name="dak-studio",
        console=False,
        icon=str(ROOT / "icon.icns"),
    )
    coll = COLLECT(exe, a.binaries, a.datas, name="dak-studio")
    app = BUNDLE(
        coll,
        name="DAK Studio.app",
        icon=str(ROOT / "icon.icns"),
        bundle_identifier="dev.cs2dak.studio",
    )
