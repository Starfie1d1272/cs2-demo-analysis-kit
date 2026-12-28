# DAK Studio 更新与迁移

## Windows 正式安装版

Studio 使用独立的每用户 Inno Setup 安装器；安装器自带 PyInstaller runtime、前端和固定版本 `cs2df`。
仅正式的 Inno 受管理安装会自动更新。启动时，可信 Python host 在约 5 秒预算内查找已验签的 staged 版本，
或取得 R2 / GitHub Release 同源的 `latest-v2.json` 与 `.sig`。发现可信新版本才打开下载窗口；
资料库、分析、导入、导出和上传入口此时尚未开放。用户可取消下载继续使用现有版本。下载后复验大小与
SHA-256，启动签名授权的 Windows 安装器，然后让旧进程有序退出，由安装器启动一次新版。不强杀、不重启系统。
接口不接受网页指定的 URL、文件、哈希或密钥。失败时可继续使用现有版本，或从正式 Release 修复；
关闭进度窗口不等于取消已经交接的安装。

`latest-v2.json` 新增 `assets.windowsInstaller`；保留原 `assets.windows` runtime ZIP 和
`install-manifest.json` 给过渡期旧版。新版不运行旧 `.bat` 替换逻辑。旧已发布安装器、便携包和历史 Release
照常可下载；便携版、RC、开发版和 macOS 不自动安装。

## 旧版一次性迁移

1. 在旧 Studio 的 **数据管理** 记下资料库绝对路径，并退出全部旧实例。
2. 用新版安装器选择 **新的程序目录**，再选择原资料库目录（含 `studio.sqlite`）。嵌套旧 runtime、同目录
   内的 `userdata` 和自定义外部目录均按实际路径选取，不猜测目录、不覆盖旧程序目录。首次安装保留默认路径，
   使用用户 AppData 下的 `DAK Studio/userdata`。
3. 新版原地打开 SQLite 与 ZIP，沿用同一资料根和现有资产布局。旧文件不会搬迁；保留旧目录以便核查。
   交接后只从新版入口使用该资料库。新版实例之间使用资料库锁；已发行的旧版不识别此锁，不能并行启动旧版和新版。
   首次迁移前安装器检查旧进程是否已退出。卸载只清除 Inno 管理的程序文件与快捷方式，程序目录含链接或无法验证时停止卸载。

## 赛事和地图资产

赛事与 `.tri` 资产由各自的发布流程维护。旧 Web Installer 根据安装清单下载赛事包和地图文件，分别写入 `assets/bundled-events/` 和 `assets/tris/`。Studio 的本地静态服务优先从这些目录提供资源。

当某张地图的 `.tri` 缺失时，静态服务根据 `tris/manifest.json` 按图下载，校验字节数和 SHA-256，并合并同一图的并发请求。下载失败时相关分析按能力提示降级。
