# 自动更新与资产分发

## 版本检查

DAK Studio 按顺序尝试以下 `latest-v2.json` 来源。每个来源的请求超时为 8 秒。

1. R2：`https://dakupdate.starfie1d.top/releases/latest-v2.json`。
2. GitHub：`releases/latest/download/latest-v2.json`。
3. GitHub 下载地址的三个 ghproxy 镜像。

桌面优先由 [Python 桥](../../python/src/cs2dak/studio.py) 检查更新。桥未返回新版本时，[前端](../../apps/dak-studio/src/lib/update.ts) 尝试读取清单，并在清单不可用时通过 GitHub API 提供手动下载入口。Windows 支持应用内更新，macOS 可从 GitHub Release 下载 DMG。

## Windows 更新

[更新清单](../../scripts/gen-update-manifest.mjs) 的 `assets.windows` 提供完整 runtime ZIP 的文件名、字节数、SHA-256 和下载地址。R2 的版本化路径为 `releases/<tag>/dak-studio-windows-<version>.zip`。

1. Studio 通过 `update_start` 在后台依次尝试下载地址，使用 `update_status` 显示进度。下载先写入 `updates/downloads/` 下的 `.part` 文件，大小和 SHA-256 验证通过后原子改名。
2. `update_apply_runtime_safe` 通过 [updater.py](../../python/src/cs2dak/updater.py) 暂存新运行时并启动 Windows 接力脚本。接力脚本等旧进程退出，交换安装目录，迁回 `userdata`、`assets`、`cache` 和 `updates`，再重启 Studio。
3. 迁移失败时保留恢复所需的目录和日志。0.8.5 及更早版本升级时，先关闭 Studio，从正式 GitHub Release 下载 Web Installer，然后选择原安装目录。

正式发布先构建并上传版本化产物和 GitHub Release，在公开安装器与清单核验通过后最后更新 R2 的 `releases/latest-v2.json`。RC 提供 GitHub prerelease 供安装验证。发布和回读顺序见[发布流程](../release.md)。

## 赛事和地图资产

赛事与 `.tri` 资产由各自的发布流程维护。安装流程根据安装清单下载赛事包和地图文件，分别写入 `assets/bundled-events/` 和 `assets/tris/`。Studio 的本地静态服务优先从这些目录提供资源。

当某张地图的 `.tri` 缺失时，静态服务根据 `tris/manifest.json` 按图下载，校验字节数和 SHA-256，并合并同一图的并发请求。下载失败时相关分析按能力提示降级。
