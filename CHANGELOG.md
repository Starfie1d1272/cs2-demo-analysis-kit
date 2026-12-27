# Changelog

DAK Studio、RivalHub Demo Uploader 及 `@cs2dak/*` 分析管道面向用户的变更记录。格式遵循 [Keep a Changelog](https://keepachangelog.com/)，版本号遵循 [Semantic Versioning](https://semver.org/)。

> 0.1.3 起面向 Studio 用户维护。`@cs2dak/*` npm 包版本由 changesets 独立管理（见各包的 CHANGELOG.md）；本文件聚焦 DAK Studio 桌面应用变更。

## [0.9.0] — 2026-12-28

### 新增

- **共享回放与热图**：2D 雷达采用 Toolkit WebGL 2 回放组件，统一光标、回合时钟和时间线；新增造成伤害与受到伤害的热图，逐帧呈现可用状态。
- **历史异常比赛仅回放**：发现跨回合结束或结果异常时保留原始 Demo ZIP 和可用回放，提示重新导出，暂不生成比分、统计和证据。用修正的同源 Demo ZIP 重新导入，即可恢复原比赛的分析。

### 变更

- **赛事经济与小枪翻盘**：明确区分 Eco、半起、强起面对全枪局的胜场、机会和胜率，队伍明细及分析导出统一使用该口径。
- **地图与武器资料**：统一地图历史版本、雷达坐标校准和武器名称，支持经验证的 Steam 构建版本；混合 3.x Demo 的赛季分析记录每场数据来源。
- **导出与数据格式**：内置 Rust cs2df 升级至 6.2.0，统一 3.x ZIP 的按需读取与轨迹解码；保留既有 5.x、6.x 原生导出工具的版本识别。

### 修复

- **回合计时与交易击杀**：统一 C4 生效和解除/引爆边界，tickrate 改变时重新计算六秒交易窗口；保留未知观测状态，避免把缺失数据当成否定结果。
- **比赛浏览和分析性能**：限制完整解析 Demo 缓存为最近三个已完成包；重复请求共用读入工作，复用单场事实、经济索引及轨迹解码，避免随着浏览场次持续保留所有原始包。
- **资料更新**：同一场比赛替换、删除或重新分析时及时失效旧比分、指标和证据，修正数据后保留原比赛身份。
- **版本校验**：修复新版本原生 cs2df 被旧版本限制拒绝从而导致导入、赛事导出失败的问题。

### 内部与维护

- **公共 SDK 和构建**：接入 Toolkit 正式稳定包并使用上游标准编译产物；拆分 Studio 与 RivalHub Demo Uploader 的发布及更新渠道，后者以独立版本提供安装包和签名更新。

## [0.8.14] — 2026-12-06

### 新增

- **RivalHub 完整比赛数据包**：上传器可将 Demo 导出为 3.1 Research ZIP，也可选择已有的 3.0／3.1 ZIP。Evidence 确认后保存 ZIP；归档失败时保留同步结果并支持再次补传。

### 变更

- **地图资源与校准**：Studio 按需加载雷达图，并统一地图坐标校准，降低应用内置地图素材体积。
- **CS2 Demo 坐标精度**：修正 3.1 Demo 的残局坐标与速度换算，并在从 ZIP 重建分析事实时保留格式来源和事实版本。
- **工具链与依赖维护**：升级 Node.js、pnpm、Python 与工作区依赖，调整桌面构建及 CI 工作流。

### 修复

- **HLTV 页面抓取**：修复无交互终端下的 Cloudflare 挑战退出，并支持通过 Chrome 的 DevToolsActivePort 建立连接。

## [0.8.13] — 2026-11-28

### 变更

- **原生 Rust `cs2df v5.0.0` 与 `cs2-demo-format/3.1`**：将 DAK Studio、RivalHub Demo Uploader 及赛事导出脚本切换至原生 Rust `cs2df v5.0.0` 二进制随包发行，移除 Python 侧 `cs2df` / `demoparser2` 与科学计算栈依赖；TS 分析与导入管道同步支持无损读取 `cs2-demo-format/3.0` 与 `3.1` ZIP（含可选 `weapons.json` 与新增状态标记）。

### 修复

- **RivalHub 上传器 3.1 兼容性**：`buildRivalHubDemoEvidenceV1` 按 V1 合法事件白名单过滤炸弹目标事件，自动剔除 `3.1` 新增的 `plant_abort` / `defuse_abort`，避免上传时被服务端枚举校验拒绝。
- **导出子进程与窗口关闭生命周期**：接通原生 `cs2df` 的取消、超时与退出清理，修复导出线程启动/关闭竞态，避免应用退出后残留子进程或临时文件。
- **赛事批处理冲突保护**：`event-export` 脚本强制校验 `cs2df 5.x`、按分段数字顺序合并同源 `-pN` 归档，并在跨源同名冲突或部分失败时拒绝冲突组并返回非零退出码。

## [0.8.12] — 2026-11-28

### 变更

- **cs2df 4.0.0 与 Python 3.14**：将内置 `cs2df` 导出器与合同依赖升级至 `4.0.0`（保持 `cs2-demo-format/3.0` 契约并兼容既有 `3.x` 导出 ZIP），并将桌面应用与 Windows 上传器运行环境升级至 Python `3.14.4`，同步更新安装器、动态运行库诊断及文档。

### 内部与维护

- **CI 工作流整理**：将 `astral-sh/setup-uv` 升级至 `10.4.0`，并移除旧版独立 Windows 上传器启动工作流。

## [0.8.11] — 2026-11-26

### 修复

- **Demo 回合重开和回档**：上传器与 Studio 导出完美平台等赛事 Demo 时保留最终计分的回合，排除被作废尝试的事件，避免因回合缺号或事件时间错位而拒绝上传。

## [0.8.10] — 2026-11-15

### 修复

- **完美平台 Demo 解析**：将 demoparser2 升级并固定为 0.42.2，修复 2026 年 11 月新 Demo 读取回合和击杀事件时的 `EntityNotFound`，恢复选手与回合数据导出，避免上传器因此提交空数据被拒绝。

### 内部与维护

- **依赖安全更新**：更新 Zod、Vite 与 launch-editor 安全补丁及相关锁定依赖。
- **依赖维护与检查**：修复 Dependabot 更新锁文件受阻的问题，保留日常与 CI 冻结安装；统一源码格式并加入格式与基础 lint 检查。

## [0.8.9] — 2026-11-03

### 新增

- **工作台与分析**：通过工作台、比赛库、分析和战术与训练四个入口，管理比赛、继续工作并查看选手、队伍、赛事及六类分析主题。
- **战术与训练材料**：创建笔记、战术阶段和人员安排，结合比赛证据组织比赛单，支持逐项讲解、Markdown 和打印。
- **分析保存与导出**：保存对象、范围和页面条件，重开时按当前资料库重新计算；统一导出当刻固定结果及来源和限制。

### 变更

- **比赛与证据**：个人单场复盘可按回合类型筛选并查看回放；跨比赛证据可逐条浏览并返回来源，保留页面筛选、位置与焦点。
- **工作台视觉**：恢复紧凑的工作台、分析和材料布局，将分析导出收进格式菜单，并改善窄屏导航后的内容排列。
- **分析范围与数据能力**：按当前对象和资料筛选分析，显示可用样本与缺失原因；队伍对比不可用时，仍可导出不含该比较的总览。
- **备战入口**：使用新的战术、职责、笔记和比赛单管理材料，移除旧备战页面和旧报告导出；不主动删除旧用户数据，保留 format/ZIP 比赛资料库。

### 修复

- **队伍评分与经济统计**：统一队伍页面的 RR 口径，修正经济首死统计；雷达场按地图坐标缩放，表格字符串排序与键盘操作更准确。
- **范围与页面状态**：修复范围编辑器重复、分析失效地图选择、选手趋势指标和开局地图选择丢失；显示所选范围及相应的回合条件。
- **资料与回放**：读取失败时保留已有角色声明、模式和地图备注；缺失或零帧证据不跳到其他回合，材料讲解显示正文与来源状态。
- **训练重点和材料操作**：改进新建入口与训练重点操作；工作台读取失败和部分旧比赛数据不再阻断其他可用资料。
- **身份与职责资料**：身份变更、受影响职责与撤销记录在同一事务中提交；队伍合并、拆分或批量改名可作为整组撤销，并在并发冲突或写入失败时保留原有资料。升级后请关闭或刷新旧页面，旧桌面壳缺少新存储桥时需更新并重启。
- **材料冲突与刷新**：材料保存和删除会检查编辑基线，冲突时保留草稿并提示加载最新版；赛事目录与点位保存的刷新失败提供对应重试提示。
- **资料库并发与重建**：保护手动重建期间的资料编辑，修复跨窗口导入归属和分析版本更新后的目录、来源缓存刷新；旧比赛延迟读取后也能重新加载。
- **队伍与个人分析范围**：按分析分组和侧别筛选队伍总览、对枪、赛季选手和主题分析，避免同名队伍混组；个人地图职责和角色声明按队伍及证据范围展示。
- **分析状态与缓存**：修复赛季缓存键冲突，区分空资料库与待更新数据；改善旧资料重建速度、页面空范围与不可用状态提示。

### 内部与维护

- **分析包边界**：按输入、事实、战术、分析、展示和编排职责收口共享包；公共表格和回放组件使用受控状态。
- **桌面候选发行**：新增独立 Windows 与 Apple Silicon RC 流程，候选说明复用本变更记录，不更新正式渠道或 npm。

## [0.8.8] — 2026-10-30

### 变更

- **RivalHub 上传器连接**：在会话内复用 HTTPS 连接，并按配对、赛程读取和 Evidence 提交设置读取超时；保留代理、证书校验和提交恢复规则。

### 内部与维护

- **Python 打包依赖**：将 setuptools 更新至 84.1.0，包含安全修复。
- **赛事上传 Worker**：更新 Wrangler 等开发依赖，并在 CI 中执行安装、类型检查和不部署的构建验证。
- **CI 与发布工作流**：更新 setup-uv Action 至 10.3.2。

## [0.8.7] — 2026-10-24

### 修复

- **Windows 上传器连接**：更新随包 Python / OpenSSL 运行库，修复连接 RivalHub 时出现的 WinError 10054；安装包内置所需运行库，并在启动日志记录实际版本。
- **旧 Demo 补枪统计**：统一从原始击杀事实重建补枪关系，修正统计、KAST、空间判断与回放投影，更新分析缓存版本。
- **命令行版本查询**：恢复 `cs2dak version` 子命令，并保留无参数入口。

### 内部与维护

- **构建与验收**：采用串行冷构建，保留发布源码来源记录；精简重复测试并保留关键流程验证，补充 Windows 上传器线上连接检查。
- **地图与文档**：复用二维多边形判定，校准模块边界、安装说明及开发入口。

## [0.8.6] — 2026-10-12

### 变更

- **旧版首次升级**：0.8.5 及更早版本使用本版安装器保留资料；新运行时继续支持自动更新，避免旧更新器在目录迁移失败后删除资料。
- **构建来源**：Studio 版本入口显示源码 revision 与 clean / dirty 状态，本地打包摘要和产物目录标明来源；正式构建校验 tag、版本和源码状态。
- **赛事统计与地图**：冻结赛事事实按稳定队伍、选手身份归并，统一消费 Core 投影；区分当前比赛图池与已有地图资产覆盖，补齐 Train 分层标定。

### 修复

- **上传收据与状态核对**：恢复已接收证据时校验收据关联，保留服务器尚未确认的状态；授权取消、下载失败和后台解析失联提供具体原因与恢复指引。
- **本地 Demo 恢复**：通过唯一原始 Demo SHA 恢复 RivalHub 关联，避免错绑；替换导入失败或取消时恢复原 Demo 与 facts。
- **同名 Demo 与旧回放清单**：不同原始 Demo 使用独立分析投影；历史冲突保留 ZIP 并提示重建，旧清单不会误指向后来导入的同名比赛，中断迁移可在重启后继续隔离。
- **Windows 升级资料保全**：迁移失败时保留新旧目录与恢复日志，成功后也保留旧根；含资料的旧嵌套安装和会覆盖自定义资料的位置在修改前停止。
- **诊断与安装日志**：保留凭据、可选输入、阵容和目标选择失败的脱敏原因；Windows 安装器默认保存本机日志并提供失败时的获取指引。

### 内部与维护

- **公共编译产物**：Maps 与其余公共分析包发布编译后的 ESM 和声明，补齐地图 JSON 与依赖来源、许可证记录；发布前以七包真实 tgz 验证 Linux 干净消费者的完整依赖闭包。npm 版本与桌面版本独立管理。
- **第三方许可通知**：Studio、Uploader 与 React 分发物保留所用上游的完整许可原文，并检查实际桌面目录、ZIP 与 npm tgz。
- **发布保护**：版本同步先校验全部目标，写入失败时尝试恢复；移除旧统计对照 API，复用 Core 事实校验，并更新上传服务构建依赖。

## [0.8.5] — 2026-10-11

### 新增

- **Windows Uploader 标准安装器**：提供包含完整应用的安装包，支持选择安装目录、创建快捷方式和修复安装；完整 ZIP 继续保留。

### 变更

- **失败诊断**：保留更具体的错误原因、失败阶段和请求编号，提供处理指引；诊断日志脱敏后可连同历史日志导出，清理失败不再覆盖原始结果。
- **Demo QA**：完善 Demo 质量提示与诊断信息，便于核查上传数据。

### 修复

- **启动与解析**：修复 Uploader 启动无响应及打包缺少解析依赖的问题；Studio 导出依赖或后台解析失败时能结束任务并显示原因。
- **赛事兼容性**：正确展示判负场次，并兼容旧版赛事目录。

## [0.8.4] — 2026-09-28

### 修复

- **RivalHub Demo Uploader 启动白屏**：修复 pywebview 启动时先暴露空 `api` 对象造成的初始化竞态；前端现在等待完整原生桥接方法注入后再初始化，并确保重复 ready 信号不会重复连接。
- **启动诊断**：在 React 启动前捕获前端异常并写入本地诊断日志，启动失败时显示可操作的错误页和日志导出入口；敏感 Bearer 凭据会在日志中脱敏。

### 内部与维护

- **启动生命周期回归保护**：新增空 API → 完整 API → 重复 ready 的回归测试，固定 pywebview bridge readiness contract。
- **Uploader 分发**：Windows ZIP / macOS DMG 纳入现有 R2 镜像，新增独立 `releases/uploader/latest.json` 与版本化 manifest，并在发布后重新下载校验 size / SHA-256。
- **CI / Release 维护**：更新并收拢 GitHub Actions 固定版本策略，保持 Dependabot 更新与 pinned action policy 一致。

## [0.8.3] — 2026-09-28

### 新增

- **RivalHub Demo Uploader**：新增独立轻量桌面上传工具，可连接 RivalHub 后多选原始 `.dem`，逐场解析、自动匹配官方 MatchMap、在歧义时人工选择目标并提交 Demo Evidence；原始 Demo 保持本地，临时 ZIP 在任务结束后清理。
- **上传诊断与安全凭据**：Uploader 使用 macOS Keychain / Windows Credential Manager 保存设备授权，失败项提供错误编号、处理建议和日志导出；提交后重新读取 RivalHub 状态，以网站确认的 `synced / needs_attention` 作为最终结果。
- **已有本地 Demo 同步**：DAK Studio 可直接复用资料库中已有 Demo 的 ZIP / facts 同步 RivalHub，避免再次解析和重复入库。

### 修复 / 变更

- **RivalHub Demo 导入内存与复用**：导出结果改为磁盘临时文件 + 分块传输，Evidence 使用 evidence profile 读取必要事实；相同 raw Demo 优先复用本地结果并更新来源路径，降低批量导入的内存峰值和重复工作。
- **Stable 击杀语义**：`dak-stable/3` 将 K、HS、trade、utility、weapon、multi-kill、KAST 的进攻击杀统一为敌方选手击杀；冻结 `playerStats` 的已知 TK 口径差异显式标记为不可比，真正的 semantic drift 继续由 Core QA 阻断。
- **Windows 安装升级**：Web Installer 使用外部 staging 并正确展开 runtime 根目录，保留 `userdata/assets/cache/updates`，安装完成后明确启动本次安装的新程序。
- **RivalHub 导入交互**：移除 RivalHub 专属拖拽入口，上传与同步统一使用明确的文件选择或本地资料库操作，减少拖拽目标歧义。

### 内部与维护

- **赛事统计聚合边界**：补齐 canonical performance facts 与透明 Tournament performance analytics，并收紧 frozen-fact validator，使 Tournament 负责结构、引用与聚合安全，不重新判定 Core 已冻结的 survival / clutch 等语义。
- **发布治理**：npm Trusted Publishing 迁移到 OIDC；桌面应用与 private workspace 统一由 `vX.Y.Z` 管理，Changesets 明确不再修改 private package 版本，公共 `@cs2dak/*` npm 包继续独立版本化。

## [0.8.2] — 2026-09-14

### 新增

- **RivalHub Demo 导入稳定性**：补齐原始 Demo 去重与修复、低内存批量导入、可恢复的进度会话和目标跳过状态；单个待人工处理项不会阻断整批任务。
- **赛事视图降级反馈**：远程 Swiss / Round Robin 优先展示 RivalHub 官方 standings，远程淘汰赛优先展示官方 bracket；官方结构缺失时明确提示并保留 compact match index。

### 修复 / 变更

- **官方赛果匹配**：以 EventRoster 的 Steam64 membership 负责 canonical team identity 与正反方向，MatchRoster 仅在目标已识别后校验单场 lineup；远程阵容缺失或不一致时进入 `needs_attention`，不再误判为地图匹配不唯一。
- **资料库元数据一致性**：身份索引只缓存 ID / hash，标签、来源路径、批量操作和重分析会读取最新 metadata，避免 stale facts 覆盖已有来源信息。

## [0.8.1] — 2026-09-14

### 新增

- **RivalHub 在线赛事与 Demo 同步**：DAK Studio 可通过浏览器设备配对读取授权赛事，并在 Event / Stage / Series 范围导入单个或批量 Demo，自动匹配官方 MatchMap 后提交 Demo Evidence；原始 `.dem` 不会上传。
- **受控赛果回写**：同步会按官方阵容、地图、比分和可选 OCR 证据校验；无法可靠匹配的 Demo 保持待人工处理，批量任务中单个失败不会阻断其余文件。

### 修复 / 变更

- **在线同步可靠性与安全性**：配对凭据改由 macOS Keychain 或 Windows Credential Manager 保存；撤销设备后在线赛事缓存会标记为过期。重试会复用相同 Evidence 请求的幂等身份，官方上下文更新后可重新生成并提交同一 Demo 的新证据版本。
- **赛果归属与展示**：按 Steam64 与官方 roster 识别队伍正反方向，保留 Demo 中实际观察到的选手昵称；地图级状态不再把整场比赛状态误投到每一张地图。

## [0.8.0] — 2026-07-13

### 新增

- **统一分析上下文**：新增 `AnalysisContext`，由应用统一持有当前语料、分析对象/关系、基线与目标；页面切换时不再各自维护互相冲突的选手、队伍或范围状态。
- **Finding 与证据返回闭环**：主页、选手和道具等分析可把有样本与依据的 Finding 定位到比赛回合/tick；查看证据后可返回来源问题与原分析上下文。
- **具体行动产物**：新增个人 `TrainingFocus`、Coach `PrepItem` 与道具 `PracticeLineup`，分别保存训练重点、备战材料和点位练习，不把普通浏览自动写入万能收藏。
- **队伍总览**：新增独立队伍入口，汇总地图盘面、阵容、经济样本和最近比赛，并把当前队伍上下文带入对枪、经济、道具和控图分析。
- **能力可用性提示**：统一展示 facts、replay、shots 和 `.tri` 等数据资格、降级原因与修复入口；`.tri` 问题可直接进入管理资产页。

### 变更

- **导航与页面职责**：侧栏收口为开始、选手复盘、对象分析和备战四组，管理沉底；赛事目录与赛事总览分离，对枪合并为单一工作台，道具价值与练习点位分离，经济页围绕转化与节奏组织。
- **我的复盘**：主页改为个人状态、优先 Finding、训练重点、开局动线、最近比赛和转化摘要的证据型复盘入口。
- **选手档案与 PRISM**：PRISM 拆分行为倾向、执行效率、样本覆盖和可用性，避免缺失信号被画成完整画像；直接进入选手页时始终提供 roster，不再形成无选择入口的空态。
- **Coach 工作台**：己方复盘与对手侦察统一读取 AnalysisContext 角色；备战清单迁移为 `PrepItem`，保留来源、队伍关系、回合证据与幂等旧数据迁移。
- **控图观察边界**：RadarField 明确保持描述性赛事基线/队伍差分，不再输出伪弱区判断；地图切换时保留当前队伍，无该图样本则明确提示，不再静默回退基线。
- **界面与响应式布局**：重排 Home、资料库、比赛、选手、队伍、赛事、经济、道具、控图、Coach 和管理页面的层级、密度、空态与窄窗口布局，并补齐应用图标和最终验收基线。

### 修复

- **上下文与 Hook 稳定性**：修复 Coach、Duel、赛事总览等页面的条件 Hook、对象静默回退、重复 scope owner 和切页上下文漂移。
- **聚合缓存与迁移**：赛季缓存升级到 v9 并统一 cache key，避免旧口径继续命中；PrepItem 迁移支持部分完成后继续扫描、按 ID 去重并幂等清理旧数据。
- **比赛工作台缓存**：限制已解析比赛模型缓存数量，避免连续打开比赛后内存无限增长。
- **BP 选边语义**：校正 PICK 后由对手选择开局边的派生逻辑，并覆盖反向选择与缺失记录场景。
- **道具 Finding**：闪光和伤害证据统一复用 presentation 层 Finding，不在页面重复构造结论。
- **入口边缘状态**：修复 Players 直接入口、RadarField 无效地图队伍、`.tri` 修复落点，以及 Team 快捷入口无法兑现队伍上下文承诺的问题。

### 内部与维护

- **产品与页面真相源**：完成产品现实审计、目标职责收口与页面级实施文档；roadmap 改为按发布、稳定性、可行动复盘、Coach 准备和研究闸门分层。
- **验收工具**：纳入 Playwright CLI 验收指引与全页面截图基线，补充 AnalysisContext、CapabilityAvailability、Finding、迁移、缓存和 BP 语义回归测试。

## [0.7.8] — 2026-07-03

### 变更

- **控图雷达显示**：降低覆盖场图层亮度、半径与饱和度，去掉普通模式的加色白爆，简化常驻图例，让底图和控图层更容易同时阅读。

### 修复

- **控图大库加载性能**：控图聚合改为边加载边累加，队伍视图与赛事基线同批产出，并减少缓存解码拷贝；49 场这类大范围加载时降低内存峰值并减少重复计算。
- **控图计算热路径**：优化 RadarField 计算循环，减少热循环临时对象、坐标拆解和 presence / sound 分配，保持输出指纹不变。
- **Windows 一键更新重启**：修复更新替换阶段的工作目录错误，避免更新包应用后在重启 DAK Studio 时卡住或失败。

### 内部与维护

- **发版流程**：补充 changelog 维护规则，要求 tag 前按上个桌面版本到当前 release commit 的完整提交范围归纳发布说明。

## [0.7.7] — 2026-07-03

### 变更

- **控图口径校准**：视野拆分为 4:3 屏幕可见与 30° 准星覆盖，并新增 800u 发声风险模式；时间轴改为 1:55 倒计时与 4x 播放。
- **控图真实分档**：基于 202 场 Major demo、2206 个长枪回合的非零频率 decile 校准各地图与各模式色阶，强化低频边界、薄弱区和偶发控制差异。
- **控图可读性**：优化覆盖场配色、薄弱区标记、真实分档图例与控图页面基础包装，减少低频区只靠透明度区分的问题。
- **道具练习**：支持从道具点位证据进入真实 demo 回放，并收缩道具练习入口复杂度，让操作列和进游戏入口更清晰。
- **安装与更新体验**：优化安装与更新相关体验，并继续整理桌面发版链路。

### 修复

- **控图缓存兼容**：雷达场缓存格式升级，旧缓存会自动失效重算，避免新旧字段混读。
- **内部维护**：精简 fast 测试分层，复用赛事包 JSON 读取逻辑，并删除多处未使用的地图、可见性与通知相关代码。

## [0.7.6] — 2026-06-29

### 变更

- **用户数据目录拆分**：`userdata/` 只保留资料库、原始 ZIP、备份与报告；官方赛事包、`.tri`、安装清单、缓存、日志、前端增量包和更新暂存分别迁到 `assets/`、`cache/`、`updates/`，避免用户清理资料库时误删更新与官方资产。
- **安装与更新保留目录**：Web Installer 与 Full Portable Zip 改为把官方资产写入 `assets/`；Windows 一键更新会保留 `userdata/`、`assets/`、`cache/`、`updates/` 四类持久目录。

### 修复

- **控图计算性能与内存**：优化 RadarField 视野场热路径，减少重复视锥计算、烟雾扫描与 BVH 相交分配；同一 Nuke 基准下无 BVH 路径约 12 倍、完整 LOS 路径约 4.6 倍提速，并避免 Worker fallback 额外保留一份 ZIP buffer。
- **教练工作台回放高度**：代表回合回放改为完整高度展示，左侧回合列表跟随右侧回放区域高度，减少回放页内部滚动。
- **R2 赛事来源标记**：从 R2 构建的赛事资产会把 `event-package.json.source` 修正为 `r2`，避免 Stage 1 / Stage 2 下载后仍显示“本地制作”。

## [0.7.5] — 2026-06-29

### 修复

- **道具价值大库 OOM**：道具价值页改为读取导入期持久化的 `utility_value` facts 投影，不再在打开页面时并发解压解析全量 demo ZIP；160 场规模打开页面时不应再触发内存峰值爆炸。
- **道具价值 facts 口径**：新增道具价值轻量事实行，按当前身份映射和队伍重命名在查询期重新聚合；提升 `analysisVersion`，旧库可从已存 ZIP 重建 facts 后获得新投影。
- **Windows 侧边栏滚动**：修复侧边栏项目过长时在 Windows 上无法滚动，导致底部入口不可点击的问题。
- **控图展示尺寸**：限制控图覆盖场画布最大宽度并按视口高度收敛，避免 Windows 窗口内地图过大、无法完整查看。

## [0.7.4] — 2026-06-29

### 新增

- **全局聚合范围**：Studio 顶层新增赛事、地图、队伍、标签与单场排除筛选，排行榜、经济、道具、控图等聚合页统一读取同一范围。
- **道具价值榜**：道具页从闪光扩展为 HE 伤害、火焰伤害、闪光、烟雾四类榜单；选手榜与队伍榜分开展示，HE/火同时支持按投掷数和回合数排序，烟雾按回合归一。
- **控图回放控件**：控图覆盖场新增播放 / 暂停控件，可直接播放覆盖场时间轴，不再只能手动拖动进度条。

### 变更

- **Studio 信息架构**：侧边栏和工作台入口重排，拆分对枪复盘、转化与节奏、道具价值、道具点位与控图页面，降低单页混杂。
- **经济与节奏页面**：重排经济视图，强化手枪局胜率、手枪转化、反转换与人数优势转换的展示标签和汇总。
- **道具榜单文案**：闪光指标改为“闪光时间 / 闪光助攻”，HE 与火焰伤害采用更直接的伤害命名，弱化队友致盲作为主指标。

### 修复

- **教练工作台回放控件不可见**：修复代表回合回放被雷达宽度和外层高度裁切的问题，窄布局优先展示回放控件。
- **控图首开与赛事基线**：优化控图页赛事基线与首开计算，减少切换范围后的重复计算。
- **Windows 更新接力脚本**：增强 Windows 更新接力脚本，提升替换阶段的路径稳定性。
- **Studio 空态与布局**：修复 Studio UI 拆分后的若干空态、表格对齐与页面布局问题。

## [0.7.3] — 2026-06-28

### 新增

- **控图 / 雷达场首版**：新增 RadarField 覆盖场原语与「控图」入口，支持 CT/T 视野、CT/T 位置、信息差分、对拼线与盲区视图；按 demo 缓存 per-match 贡献，切换范围时复用缓存聚合。
- **更新通道**：左下角新增正式版 / 测试版通道。正式用户默认 stable；测试机可切到 beta，读取独立的 R2 beta manifest。
- **前端增量更新**：应用内更新 manifest 可优先下发 `studio_web` 小包，前端增量安装到 `userdata/studio-web` overlay；涉及 Python bridge / 依赖 / 打包链路时自动退回完整 runtime 更新。

### 变更

- **发布流水线分层**：新增 Windows-only Beta Update workflow，测试版只上传 beta runtime 或 web patch，不构建 macOS、installer、full zip、events、tris。
- **更新包策略**：新增 `release-update-policy.json`，根据变更路径自动选择 web patch 或 runtime；未知路径保守走 runtime。
- **Release 安装说明**：区分已安装用户应用内更新、首次联网安装、离线 Full Zip 与开发者 Core Zip。

### 修复

- **安装包体积回归**：打包时移除 Vite 构建产物里的 `tris/`，避免本地 `public/tris` 符号链接被复制进 runtime 包。
- **Studio 工作台 UI 问题**：修复资产面板、主页、教练页与道具页的若干布局与展示问题。
- **雷达场口径**：盲区改为绝对视线盲区，配色改用 DAK 分层色阶，避免彩虹热力图干扰判断。

## [0.7.2] — 2026-06-27

### 修复

- **Windows 一键更新重启失败**：修复接力替换阶段 `name 'work_dir' is not defined`，更新包解压后会从 staging 目录启动 `apply-update.bat`，避免在“正在重启”时中断。

### 说明

- 受影响版本（含 0.7.0 / 0.7.1）的旧 updater 会在执行替换前报错，因此这些版本无法可靠地通过一键更新自修复。请手动下载 `0.7.2` 的 Web Installer 或 full portable zip 安装一次；从 0.7.2 起后续一键更新恢复。

## [0.7.1] — 2026-06-27

### 修复

- **桌面端在线资产清单读取**：修复在线赛事 / 地图资产 manifest 在桌面壳内读取异常的问题，便于 Windows 真机验证自动更新、资产下载与赛事拉取链路。
- **主页与工作台布局**：调整工作台布局，并修复主页动线播放入口与显示问题。
- **对枪机制急停口径**：急停阈值改为按武器移动速度计算，避免不同武器共用固定阈值导致的机制判断偏差。
- **复盘指标文案**：统一复盘指标展示文案，减少同一指标在不同视图中的命名漂移。

### 内部与研究

- **覆盖场原型验证**：新增 CT/T 视野、CT/T 位置四基础场，支持队伍 − 联赛基线差分与逐秒 HTML scrubber；修复差分 denom 归一化并补齐 `delta-tVis` / `delta-ctPres` 输出。该原型仍为研究验证，不作为 0.7.1 产品入口。
- **赛事脚本通用化**：清理 Cologne 一次性探针，保留到 `docs/archive/2026-06/cologne-probes/` 作为研究证据；赛事制作脚本收敛为通用入口，Cologne event spec 移入 fixture provenance。

## [0.7.0] — 2026-06-24

### 新增

- **科隆 Major 2026 内置赛事**：Stage3（Swiss BO3，33 场）与 Playoff（单败，7 场）由安装器预装到本地，Gallery 一键载入即完整分析（facts / LOS / 战术聚类）。Stage1/2（各 33 场）通过 R2 在线下载。四阶段共 106 场，含全量真实 BP。
- **赛事画廊（EventGallery）**：内置、在线、示例三类赛事共用卡片；按 `group` 折叠为单张赛事卡（科隆四阶段 → 一张 "IEM Cologne Major 2026"）；管理页拆「获取赛事」/「已导入赛事」，kind/source 中文映射。
- **资产管理中心**：管理页「身份 / 资产 / 赛事」三 Tab。Demo 资产（场次/原始 ZIP 占用/旧口径计数/缺 .dem 路径 + 批量重建）；`.tri` 已装/缺失矩阵 + 单图下载/补全全部缺失；桌面走 Python 精确分类存储，浏览器走 `navigator.storage.estimate()`。
- **统一 AnalysisManifest**：收敛 `formatVersion` / `analysisVersion` / `reportVersion` / `appVersion`；导入写 `entry.builtWith`，旧口径标记 stale，**从已存 v3 ZIP 一键重建 facts**（无需 .dem 或 cs2df）。
- **HLTV 来源链接**：赛事管理页、BP 流程、系列工作台、赛事制作器四处可点击外链到 HLTV results/match 页面。
- **导入并行化**：facts 抽取（含 .tri LOS）从主线程移入 worker 池；批量导入滑动窗口并发，兼顾吞吐与内存。
- **`.tri` 资产包按需下载**：首次用到某图时从 R2 自动下载到 `userdata/tris` overlay；资产 Tab 可查看矩阵并一键补全全部缺失。
- **DataTable 通用数据表**：内置排序 hook + 分页组件，Coach/经济/道具/选手等视图全部迁入。
- **赛事 bracket 可视化**：瑞士轮战绩图 + 单败/双败/GSL 淘汰赛 bracket，制作器与观看侧共用。
- **RivalHub event-package 桥接**：`event-package/1.0` 合同落地，Event/Stage/Series/Map 四级结构，支持从 RivalHub 赛事数据一键生成 DAK 可用资源包。
- **TeamComparison v0.2**：赛前侦察模式，地图池对比表（我方/对手胜率 + 高频打法）。
- **教练聚类增强**：经济筛选入口、进点 evidence 展示、道具落点空间聚类。
- **选手 Flash Value 排行**：排序、分页，闪光分析优化。
- **r2 赛事一键重新拉取**：demo 被删或换机后从 live manifest 按 slug 补齐。
- **赛季视图队伍筛选 + 赛季排行榜升降序切换**。

### 变更

- **`.tri` 外置 + 安装期预取**：不再打进安装包。Web Installer 安装阶段按需预取所需 `.tri` 到 `userdata/tris/`，首启即完整。运行时缺图自动按需下载兜底。
- **Web Installer**：小 setup 下载器，安装阶段联网拉取 runtime + 内置赛事包 + 所需 `.tri`，sha256 校验，首启完整体验。
- **cologne-build 按 stage 出独立包**：4 个 `{slug}-{stageKey}.zip`，各带共享 `group` 供 Gallery 折叠。Stage3/Playoff 由安装器预装，不再打进 Vite bundle。
- **event-export 压缩等级 9**：`--compress-level` 透传，spec.export 可配，默认 9。
- **contract 扩展**：`event.sourceUrl` / `event.group` / `series.matchUrl` 可选字段，`eventsManifest` 支持 `description` / `builtin` / `group`。
- **管理页重构**：资料库维护与赛事入口合并为 ManagementView。
- **导航文案统一**：Tab 名称与排序收敛。
- **示例 event-package 化**：7 场职业决赛组装为 `sample-pro-finals-2026.zip`（7MB），与科隆同路径导入。旧 7 个 sample zip 保留供测试。
- **导入性能**：跳过 replay/duels zod 深拷贝，峰值内存砍半；normalizeDemoPackage 幂等，workspace model 懒算。
- **资料库日期收口**：`entryDate` 统一从 meta.matchDate 取，赛事包导入从 `series.completedAt` fallback。

### 修复

- **双败 bracket LR 镜像编号**：避免败者重遇胜者组对手。
- **player:v2 缓存 key**：淘汰旧 `PlayerSeasonInsights`，`bestEnemyFlashes` 恢复正常。
- **道具实验室黑屏**：LineupView Hook 顺序修复。
- **赛事导入 sha256 全局优先匹配**：不被 demo 与包内队名拼写差异挡住。
- **ratingSeed 放宽为 number**：被碾压方 rrBase 可为负。
- **阵营筛选同步**：雷达卡片与表格同时过滤。
- **bracket 列等高**：各轮次 stretch + 居中。
- **event-export hash 含 dash 的正则**：修复 rar 文件名匹配漏 13 个文件。

> 完整路线图见 [`docs/roadmap.md`](docs/roadmap.md)。

## [0.6.5] — 2026-06-16

### 修复

- **更新弹窗「没有一键更新按钮」**：`checkForUpdate` 之前用浏览器 `fetch()` 拉 manifest，
  但 `http://127.0.0.1` 的 webview 跨域请求 R2/GitHub，manifest 始终被 CORS 策略
  拦截，静默退回 GitHub API 兜底（返回的 Release body 无资产字段）。修复为桌面壳走
  Python 桥 `window.pywebview.api.check_update()` — Python 侧 `urllib` 拉 manifest
  不受浏览器 CORS 限制，命中 0.6.5 manifest → 自动出现「更新到 v0.6.5」按钮。
- **弹窗显示安装说明而非更新日志**：同上原因（API 兜底返回 Release body），改为 Python
  桥返回 manifest 的 `notes`（发版 CI 已注入 CHANGELOG 本版本段）；manifest 无 notes
  时自动从 GitHub 原始 CHANGELOG.md 提取对应版本段做兜底。

### 变更

- **更新弹窗 changelog 支持 markdown 渲染**：新增 `Changelog` 组件（轻量内联渲染，
  支持 `###` 标题、`-` 列表、`**加粗**`、`` `行内代码` ``），替换之前的 `<pre>` 纯文本。
- **弹窗布局精简**：安装说明移出弹窗（保留在 GitHub Release 页面），弹窗只展示当前版本
  的变更内容 + 更新按钮 + 稍后提醒。
- **`checkViaGitHubApi` 简化**：移除脆弱的 Release body `---` 分隔符解析，只返 URL+版本号。

### 道具实验室（LineupView）

- **常用道具库每页 16 → 20 条**：Windows 上不再缺底下一节，分页更紧凑。
- **新增 CT / T 阵营 Tab 筛选**：Tab 切换仅过滤表格行，不影响雷达展示；各 Tab 显示该阵营数量。

### 基础设施

- **`.tri` 外置验证（0.6.4）**：R2 `tris/manifest.json` 已上线（18 张图），
  `de_mirage.tri` 等随机抽检 200 OK。无侵入改动。
- **Python 端 `_MANIFEST_URLS`** 补齐 ghproxy×3，与前端 `update.ts` 保持一致。
- **删除 `_fetch_changelog_for_version` 死代码**（发版 CI 的 `--notes-file` 已注入 manifest）。

## [0.6.4] — 2026-06-16

### 变更

- **`.tri` 碰撞几何外置，安装包 ~220MB → ~20MB**：`.tri`（~200MB 全量）不再打进
  onedir。发版 CI 改为把 awpy `.tri` 与清单同步到 R2（`tris/<map>.tri` +
  `tris/manifest.json`，`aws s3 sync --size-only` 仅在 awpy 更新时才真正再传）；
  桌面壳首次用到某图时由静态服务 `_StudioStaticHandler.do_GET` 按 manifest 下载到
  `userdata/tris` overlay（sha256 + size 校验、并行导入按图加锁去重），下载失败只
  降级（跳过静态墙体 LOS）。worker/主线程的 `fetch('./tris/<map>.tri')` 无需改动。
  这也让需要真机验证的「全量更新闭环」更快——下载体积从 ~220MB 降到 ~20MB。

## [0.6.3] — 2026-06-16

### 修复

- **`cs2dak.updater` 未被打包，致 pywebview 桥无法暴露更新方法**：`studio.py` 中
  `from cs2dak import updater` 在三个函数体内惰性导入（`_run_update_job`、`update_apply`、
  `tri_download`），PyInstaller 静态分析无法追踪，导致安装包缺失 `cs2dak/updater.py` 模块，
  `window.pywebview.api.update_start/update_status/update_apply` 无法暴露给 JS 桥，
  桌面版侧栏看不到一键更新按钮。修复为顶层 `from cs2dak import __version__, updater`
  + `packaging/cs2dak-studio.spec` 显式 `hiddenimports += ["cs2dak.updater"]` 双保险。

## [0.6.2] — 2026-06-16

### 新增

- **更新弹窗（changelog 展示）**：启动检测或手动检查到新版本时弹出模态框，显示版本号与更新说明（`latest.json.notes`），提供一键更新或稍后提醒。侧栏仍保留更新入口，不因弹窗关闭而消失。
- **手动「检查更新」按钮**：侧栏底部新增按钮，随时重新拉取 manifest 检测新版本；无更新时短暂显示"已是最新"后恢复。
- **侧栏「数据目录」入口**（桌面）：一键在系统文件管理器打开 userdata 目录（资料库 SQLite / demo blobs / 缓存 / 日志 / `.tri` overlay），便于手动备份与排错；路径作 tooltip 展示。浏览器无本地目录概念，不显示该入口。

### 修复

- **`sync-version.mjs` 漏同步 `uv.lock`**：发版时 Python 锁文件的 `cs2dak` 版本号字段未随版本脚本更新，导致每次发版后 `uv run` 重建锁文件产生额外 diff。已在 `pyTargets` 中补录该条目。

## [0.6.1] — 2026-06-16

### 新增

#### 自动更新与资产管理（基础设施）

- **manifest + 镜像驱动的更新检查**：不再依赖 `api.github.com`（国内常被墙/限流）。客户端按 **R2 → GitHub → ghproxy** 顺序拉取 `latest.json`（8s 超时失败转移），全部失败再退回 GitHub API 兜底。发版 CI 自动生成并发布 `latest.json`（`gen-update-manifest.mjs` 算 sha256/size，`asset.urls` 同序）。
- **Cloudflare R2 镜像（国内可达）**：自建 R2（`cs2dak-assets` + 自定义域 `dakupdate.starfie1d.top`）作最高优先级镜像。发版 CI 在 GitHub Release 之外把 Windows zip 与 `latest.json` 同步上传到 R2；GitHub Release 仍是权威源，公共 ghproxy 为最后兜底。
- **应用内一键更新（Windows）**：侧栏 `UpdateControl` 在桌面壳 + 有当前平台资产时提供一键更新——经 pywebview 桥下载（镜像失败转移 + sha256 校验）、解压、side-by-side 接力替换（等本进程退出→旧目录改名→新目录就位→搬回 `userdata`→重启→清理），失败回滚不变砖。否则退回 Release 页面手动下载。
- **`.tri` 资产外置 overlay**：静态服务 `/tris/` 支持 `userdata/tris` overlay，外置/手动放置/下载的 `.tri` 优先于打包内置；`tri_download` 桥支持按需下载。是去内置化（瘦安装包 ~200MB）的地基；当前仍内置 `.tri` 作回退，无回归。

> ⚠️ Windows side-by-side 接力替换路径需真机冒烟验证（macOS/CI 只覆盖纯函数）。

#### Killfeed 与回放

- **穿墙击杀（WB）徽章**：killfeed 标注穿墙击杀。
- **回放死亡标记**：2D 回放在死亡位置绘制叉叉标记。
- **sandbox 噪音抑制**：过滤训练/sandbox 场景的噪声事件。

### 性能

- **导入 facts 抽取移入 worker 池**：原先 ZIP 解析在 worker、但最重的 facts 抽取（视野锥/`.tri` LOS 遍历）仍在主线程串行跑，批量导入会长时间冻结 UI。现在解析 + 建 BVH + 榨 facts 全在导入 worker 内完成，只把紧凑的 `{meta, facts}` 回传主线程（含 replay 的整包不再跨线程克隆）。worker 取与主线程同一份静态 `.tri`（base URL 由主线程算好传入）与 callout grid，输出与主线程逐字节等价；tri/callout 缺失或 worker 异常时回退主线程，行为不变。
- **批量导入并行化**：导入循环由逐场串行 `await` 改为滑动窗口并发（并发 2），多场在 worker 池里并行解析 + 抽取、且全程不冻结 UI。并发取 2 以兼顾吞吐与渲染器内存峰值（每场 worker 需驻留一份完整 DemoPackage）。
- **库内重构**：`extractMatchFacts` 的 worker/主线程两条路径共用同一份纯抽取逻辑；`DemoMeta`/`metaFromPackage` 抽到无存储依赖的 `demo-meta.ts`，供 worker 与主线程共用。

### 修复

- **教练战术聚合队伍改名未生效**：facts 聚合三入口（赛事洞察/队伍对比/赛季汇总）重放 `teamRenames`，改名后的队伍正确合并为一行。

## [0.6.0] — 2026-06-16 (0.6.0 教练工作台 + maps 默认位)

### 新增

#### 教练工作台战术聚类 0.6.0

- **TacticalRoundFact 提取**：替换旧 OpeningPatternFact。每存活 side 一行，携带多时间切片双层站位（阵营专属默认位 + 深层图权）、双点投入人数/道具/最深推进、进点节奏桶（rush/fast/mid/late）、首杀、经济、下包状态。
- **战术聚类**（`buildTacticalClusters`）：双层 basis（defaults/advanced）序列化进 key，道具移出 key 改为关联统计；复合 key = map + side + targetSite + 首切片 defaults + entryAnchors + 节奏桶。
- **RadarTrails 共享雷达叠加组件**：从 TrailsView 抽出，world-space 输入、内部投影。`TrailsView` 改造为消费它。
- **PatternExplorer 三栏布局**：簇列表/雷达快照/数据摘要+证据回合表；`autoName` 模板自动命名（锚点名 + 节奏）。
- **判断层 v0**：疑似道具佯攻检测（site 道具≥2 且进点 0 人）。
- **CT/T 视角切换** + **页内回放** + **对手抽象**：CoachView 支持 CT/T 双视角查看 pattern，回放直接嵌入教练页内，对手对象解耦为可配置。
- **进点 A1/A2 区分** + **C4 轨迹佯攻判定**：双点投入统计区分包点入口子区域；C4 全程轨迹辅助判断是真打还是佯攻。
- **切片时间标签** + **聚类双层大分类**：snapshots 时间切片加标签；聚类按先深层后表层分层。
- **备战清单持久化 + Markdown 导出**：新建 `playlist.ts`（PlaylistItem 类型 + `playlistToMarkdown`），series.ts 追加 playlist CRUD。
- **MapPoolTable 地图池比较表**：按地图列出我方/对手样本胜率+对手高频打法+备注列，CoachView anti tab 主体。
- **资料库服务器筛选 + 日期区间 + 批量删除/重导**。

#### Maps 包 — 默认位资产

- **七图阵营默认位固化**：数据驱动归并脚本（`scripts/derive-default-positions.ts`），11 场 NJU+24 场职业共 110 场样本，7 张竞技图的 CT/T/争夺三组口径固化到 `default-positions.ts`。
- **审核报告管线**：脚本输出可读审核报告（含 T/CT 高频占有、≥5s/≥10s 连续驻留率、相邻转换边证据）、双语 callout、三组口径（T 默认/CT 默认/争夺区）。
- **多轮迭代精度**：草案归并→人工抽查→微调归并→重跑报告。

#### Maps 包 — callout 网格 3D 化

- **3D 多数表决 callout 网格 + `calloutAt()` 接口**：三维空间位置直接查 callout，替代人工映射。
- **callout 条目统一格式**：全部改为 `{cn, tendency?}`，`regionOfAnchor` 三步查找机制。
- **`CALLOUT_NAME_CN` 更名为 `CALLOUT_DICT`**：统一命名规范。
- **`targetRegionFromCallout` 改为委托 `calloutTendency`**：消除重复的阵营倾向逻辑。
- **route zone 中文名统一取自 callout-names**：消除 route 和 callout 间的中文硬编码重复。

#### 回放

- **地面掉落拆弹器标注**：Defuse Kit 落地即标注可见。

#### 公共模块

- **Base64 分块编码模块**：避免大文件栈溢出。

### 性能

- **`.tri` 碰撞几何 BVH 建树加速 ~60%**：`buildTriangleBvh` 质心预计算一次 + median 划分改用 quickselect，建树复杂度从 `O(n log²n)` 降到 `O(n log n)`（de_inferno 等大图首次加载尖峰从 ~18s 降到 ~6s）。LOS 结果与树结构无关，输出完全不变（golden 测试全绿）。批量导入内置 demo 的整体耗时显著下降。
- **消除批量导入/删除 OOM**：`StorageAdapter` 加 `deleteByPrefix`，批量重导不再内存爆炸。
- **CoachView 合 state + facts OOM 修复** + **PatternExplorer 缓存清理**。
- **经济标签统一为标准中文**。

### 修复

- **教练页 CT/T 语义修正**：佯攻/下包率口径修正。
- **PatternExplorer 回放缓存传参类型补全**。
- **资料库日期范围不再折行** + 教练页内回放铺满不重叠。
- **UI token 合规**：悬挂变量、旧死 CSS、PatternExplorer 样式。

### 清除

- 旧 `OpeningPatternFact`、`PatternTable`/`formatPatternBasis`/`formatGrenades`/`GRENADE_LABEL` 等废弃代码删除。
- Route 动线资产标记归档。

## [0.5.4] — 2026-06-14

### 新增

- **facts 本地持久化投影层**：导入 demo 时提取紧凑 facts 行并落盘（`FactsStore`），
  视图按 scope 读投影，不再每次重聚合整个 AnalysisBundle。涵盖 13 个命名空间：
  选手数据、机制样本、cohort 行、对枪、战术路线、阵容、赛事等。
- **双存储后端**：开发/浏览器走 IndexedDB；桌面 pywebview 壳走 Python SQLite
  （`userdata/studio.sqlite`），业务层零感知后端切换。
- **重导自动回写 facts**：重新导入 demo 时同步更新 facts 行，保证投影与资料库一致。

### 变更

- `TrailsView` / `CoachView` / `LineupView` / `MatchView` 切换为读 facts 投影，
  不再重复跑全量聚合；首次访问后热路径几乎无 CPU 开销。
- 批量标签更新与队名重命名改为并行写入（`Promise.all`）。

### 清除

- 移除 `rrInputs` facts 命名空间（只写不读；RR/PRISM 数据源为 `cohortRows`）。
- 移除各 facts 行上的 `version` 字段（`MATCH_FACTS_VERSION`，只写无读端）。

---

## [0.5.3] — 2026-06-14

### 修复

- **急停成功率 / 视觉反应 / 预瞄误差恢复显示**：这三项依赖 cs2df 的 `duels.json`
  满 tick 战斗窗口，而该流被 `--research` 开关默认关闭。Studio 的两个导出入口
  （桌面 pywebview 与 dev 中间件）此前都未启用，导致新导出的 demo 这三项一律显示
  `—`——与 Windows 打包无关。现导出统一默认启用 `--research`。**需重新导出旧 demo
  才会回填这三项指标。**
- **开局动线按身份归并选手**：选手下拉此前用原始 `steamId64`，多账号不合并、不应用
  显示名；现接入身份归并，同一人的多账号合并为单个候选，按每场实际出场账号叠加动线。

### 变更

- 内置示例 ZIP 用 `--research --compress-level 9` 重导（含战斗窗口，体积升至
  ~0.7–1.3MB）；日常导出仍用默认压缩级别。
- **机制档案投影入口**：抽出 `buildPlayerMechanicsProfileFromRows`，为后续 facts /
  SQLite 存储改造下选手机制档案提供"逐场派生 → 跨场投影"的聚合接缝（行为不变）。

## [0.5.2] — 2026-06-14

### 新增

- **StorageAdapter 接缝**：业务层与 IndexedDB 解耦（`records()` / `blobs()`），
  换 SQLite + 文件系统后端只需改单例工厂，业务模块零改动。附带
  fake-indexeddb 持久化测试，覆盖 `entries()` 事务时序与 blob 字节往返。
- **自建多线程静态文件服务**：替代 pywebview 单线程内置 server，大资源
  （三角几何 / 雷达图）使用 `public, max-age=31536000, immutable` 缓存头，
  稳定端口范围（51780–51799）确保 WebView origin 持久化可靠。
- **Lineup 雷达 Top-N 切换**：支持只展示聚类次数最密集的 20/40/60 条，
  默认 20 条保持地图干净；鼠标悬停或表格选中时临时绘制选中项。
- **回放目标结束时间**：2D 回放帧范围优先对齐下一回合 startTick 边界，
  保留回合结束余韵但不到长空窗口（实验性，需 cs2df ≥ 3.0.3 导出包）。

### 变更

- **Windows 打包从 onefile 改为 onedir**：不再把 540MB 三角几何/静态资源
  塞进单 exe，启动时间与 Defender 扫描压力显著降低。
- **Lineup 聚类容差调大**：出手位置 128→192 units，爆点位置 160→240 units，
  聚类结果更自然，同路线同区域的投掷物更易归入同一类。
- **PyInstaller 依赖精简**：排除 CLI-only 的 typer/rich/shellingham，
  打包产物约减少 20–40 MB。
- **Roadmap 更新**：0.5.x 已完成项标记，0.7 存储改造描述措辞更新。

### 上游

- **cs2-demo-format 升至 3.0.3**：修复 `__version__` 长期卡在 3.0.0 的问题，
  回放事件窗口延至下一回合 startTick 边界，回放测试覆盖全覆盖。

## [0.5.1] — 2026-06-14

### 修复

- **导出文件名恢复描述性命名**：0.5.0 切换到 cs2df 导出器后，导出的 ZIP 文件名退化为
  原始 `.dem` 文件名直接换后缀。现已复原：有队名时输出
  `日期_地图_队A-vs-队B_比分A-比分B.zip`，无队名时输出
  `日期_地图_比分A-比分B_原始文件名.zip`。

## [0.5.0] — 2026-06-14

> 本版是 v0.4.x 以来的累积里程碑：底层迁移到 cs2-demo-format v3，对枪/机制实验室深化，
> 教练工作台与系列赛/BP 首版，新增「我的主页」。各模块成熟度见
> [docs/stability-tiers.md](docs/stability-tiers.md)。

### 新增

- **我的主页**：选手索引中标记「这是我」（pin），主页编排趋势速览、「本周该练什么」
  与最近比赛，零新信号、全部复用既有 view model。
- **对枪与枪法机制实验室深化**：engagement 切分、对枪三分类
  （contested / suppressed / caught_off_guard）、HP 分档、lethal burst 锚定 TTK、
  首发命中 / 扫射 / 急停 / 一枪致命 / 开枪节奏；**反应时间与预瞄经 `.tri` BVH 静态 LOS
  转正**（无 `.tri` 时退化为窗口起点并如实标注）。
- **教练工作台 + 系列赛/BP**：系列赛工作台（BO3/BO5 分组、各图 tab、比分、跨图记分板）、
  BP/Veto 录入全流程（`VetoInputDialog` + `SeriesVeto` schema + `BpView`）、
  anti-strat 报告 Markdown 首版。
- **道具实验室 Lineup Library 重写**：跨场聚类、callout 中文解析、SVG 雷达渲染
  （发射线 + 双端标记）、排序分页与表格/地图双向高亮。

### 变更

- **迁移到 cs2-demo-format v3（3.0.2）**：契约升级，事件按 `playerIndex` 引用、
  列式 `shots`、8Hz `replay` 全状态流；`positions-1s` 移除，空间消费改读 replay + `place` 列。
  Python 侧切换为 PyPI `cs2df` 导出，本仓库只保留 GUI/Studio 壳。**旧 v2 包不再兼容，
  需用 `cs2df` 重导。**
- **公共原语收敛**：EmptyState / EvidenceLink / MetricInfo 统一空态、证据跳转与口径说明。
- **内置示例替换**：IEM Kraków 2026 BO5 + PGL Astana 2026 BO5（v3 重导，自动归组 + BP 预填）。
- **文档全面重写**：README v2→v3 翻新，新增分阶段集成接缝（[integration.md](docs/integration.md)）、
  路线图收敛 0.5/0.6/0.7、新增稳定性等级文档。

### 性能

- **测试分层 + CI 并行化**：快测 94s→16s；缓存 `.tri` 对枪分析、BVH LRU 淘汰、
  共享 IDB 模块、LOS-heavy 派生模型按 demo 集合 + identity version 写入 IndexedDB 复用。

### 修复

- **2D 回放**：replay 流 delta 解码、全甲/半甲区分与护甲条独立布局、主武器回溯、
  武器名 double-encode 与刀（knife 中文不匹配）修复。
- **系列赛**：系列 ID 稳定化、孤儿 BP 清理、预设 BP。
- **对枪机制 LOS 口径**：过滤开局前伤害伪影，不计入 ADR/武器伤害/机制统计。

## [0.4.3] — 2026-06-12

### 新增

- **人数优势转换**：经济与节奏页新增 5v4 / 4v5、5v3 / 3v5 的回合状态转换统计，
  按每回合首次进入对应人数状态记录机会数，展示优势方转化率与劣势方翻盘率。

### 变更

- **经济节奏明细矩阵重设计**：经济与节奏页明细矩阵全面重排版。

### 性能

- **导出器提速**：player-stats 复用已算好的 damages/clutches 不再重跑；
  回合归属查找改 dict + bisect，从逐事件线性扫描降为 O(log n)。
- **Studio 数据层提速**：IndexedDB 单例连接复用；聚合缓存拆轻量 meta 表，
  命中/清理不再重写数 MB 的 summary 本体（缓存库 v1→v2，向后兼容）；
  ZIP 解析改固定 worker 池复用；赛季 cohort 构建去 O(players²)。

- **赛事中台冷启动提速**：赛事总览 / 经济与节奏页改走轻量 TournamentInsights 缓存，
  不再为了地图、经济、手枪局等赛事统计先构建完整 cohort、排行榜、选手档案和 RR/PRISM。
- **道具页聚合提速**：Flash Value 多人排行改为一次扫描全量 demo，避免每个选手重复扫描
  全量击杀/闪光事件。
- **选手档案内存优化**：逐场洞察改为按选中选手懒加载并缓存小结果，不再把全量 DemoPackage
  数组长期保存在 React state。

## [0.4.2] — 2026-06-11

### 修复

- **聚合 OOM**：逐场加载 DemoPackage 替代 Promise.all 全量加载，聚合完成后释放 pkgCache 降低峰值内存。
- **队伍改名接入聚合**：改名后同队不同名的比赛自动合并（加载阶段替换 pkg.match.teamA/B.name）。

### 变更

- `IdentityOptions` 新增 `teamRenames` 字段。
- `library.ts` 新增 `clearPkgCache` 导出。

## [0.4.1] — 2026-06-11

### 新增

- **管理视图**：选手身份归并（合并/拆分/改名）、队伍改名、操作历史撤销。
- **管理视图**：独立 IndexedDB 库持久化身份映射，支持单步撤销。
- **回放回合结束时间**：2D 回放 scrubber 延伸到回合结算时间，时间轴完整覆盖回合全周期。
- **资料库全部重新导出**：批量重新导出有 .dem 路径的条目，串行执行、失败不打断、汇总结果。
- **聚合范围队伍筛选**：CohortScope 新增队伍维度筛选。
- **开局动线范围基准切换**：支持「地图最近 N 场」或「该选手在该图最近 N 场」。
- **开局动线轨迹透明度滑块** + 轨迹/道具独立开关。
- **比赛工作台搜索框**：50+ 场时搜索过滤（队名/地图/文件名）+ 按地图分组。

### 变更

- **经济矩阵重设计**：按高低经济（lowEconomy/highEconomy）重排，手枪局不入矩阵，同档对局不出胜率（原 teamA:teamB 跨场无意义）。
- **Flash Value 分层命名**：总致盲秒 / 致盲人次 / 均致盲每颗 / 净价值每颗，解决「4 人白 25 秒」的困惑。
- **反转换（破局）**：UI「破局」改名「反转换」，新增 breakRounds + breakRatePercent。
- **首死分层**：新增全枪全弹局首死（最有分析价值）与 anti-eco 首死，低买局首死降级为参考。
- **比赛工作台「开局对枪」改名「首杀尝试」**。
- **RR 六账户条形按最大绝对值归一化** + 正负号显示。
- **RR 标签统一**：`RivalHub RR` → `RR`，`Rating 2.0` 不变，tooltip 展开全称。
- **DemoPackage 持久化到 IndexedDB derived 表**：三级缓存（内存→derived→ZIP 重建），导入时顺手写入，聚合不再反复解压 ZIP。
- **赛季缓存改为按 scope key 多条存储 + LRU**：切换地图/范围不再互相覆盖。
- **赛季缓存绑定身份版本号**：身份变更自动失效重算。

### 修复

- **OT 换边公式**：采样优先 + 公式 fallback 同时修正。
- **烟雾 pairing 从 O(n×m) 降为 O(n+m)**。

### 测试

- 新增 14 个 identity 单元测试（合并/拆分/改名/队伍改名/buildCohortIdentityMap）。
- 新增经济矩阵 / 反转换 / 首死 / flash 断言。

## [0.4.0] — 2026-06-11

### 新增

- **经济与节奏模块**（赛事中台子页 + 独立页面）：经济类型胜率矩阵、队伍手枪局胜率与
  第二局转化率、eco/semi 翻盘排行三项经济洞察表。支持聚合范围过滤。
- **道具实验室模块**（独立页面）：跨场 Flash Value 排行（投掷数 / 敌我致盲秒数 /
  净价值每颗）与负收益队闪 Top 证据列表，每点击可跳转对应比赛回放。
- **选手档案武器画像**：武器击杀数柱状图，替换旧式表格，更直观展示武器偏好。
- **选手档案个人趋势**：ADR / KAST / FK-FD / Util/R 按比赛时序的交互柱状图，
  每柱可点击跳转到对应比赛工作台。
- **赛事中台武器击杀榜**：跨场武器击杀数、HS%、最高选手。
- **证据 + insights → 2D 回放深链**：选手档案内 Flash Value / Mistake Review 的
  证据按钮、个人趋势柱图均携带 round/tick，点击直达比赛工作台对应回合。
- **资料库批量标签**：多选 demo 后批量添加或移除标签。
- **资料库重新导出**：对有记录原始 .dem 路径的条目，一键重新导出并替换。
- **资料库 ZIP 解析移至 Web Worker**：批量导入时主线程不再卡死。
- **RR 透明化面板**（比赛工作台·选手故事页）：展示选手 single-match RR、
  combined RR、职业基线状态、combat context factor，以及全部 68 项 indicators
  分组可视化（Combat / Opening & Trade / Clutch & Weapon / Utility & Economy）。
- **选手故事页 RR indicator**：scoreboard row 列头旁展示小圆点 indicators。

### 变更

- **RR 口径统一为 frozen pro baseline**：`@rivalhub/rival-rating` 升级 0.3.0。
  单场和赛季 RR 均锚定同一份职业 baseline（不再赛季内正态归一化），跨赛季
  可比。PRISM / strong / weak 标签仍保持 cohort 相对语义不变。
- **exporter OT 换边逻辑**：优先从 freeze end 后 tick 采集玩家 team_num 判断
  阵营；旧公式仅作为采样数据不可用时的 fallback（已一并修复 OT 公式 bug）。
- **exporter 烟雾结束时间**：弃用 projectile 段尾采样，改用引擎事件
  `smokegrenade_expired` + entity ID 配对，烟雾实际结束时归零。

### 修复

- **OT 换边公式反了**：`ot_block % 2 == 0` 时本应交替阵营，旧代码却保持初态。
  现已修正（采样优先 + 公式 fallback 同时修）。

### 性能

- **烟雾 pairing 从 O(n×m) 降为 O(n+m)**：Python exporter 中用 dict index 替代
  线性扫描，单场 30+ 烟雾的效率改进。
- **`formatPercent` / `formatMatchLabel` 工具函数**：消除 9+ 处重复的百分比
  格式化 ternary 和 3 处重复的比赛标签拼接。

### 模块边界

- `packages/core/src/scoreboard.ts`：`playerScoreboardRowSchema` 新增 `indicators` 字段。
- `packages/contract/src/analysis.ts`：类型对齐 `@rivalhub/rival-rating` 0.3.0，
  RR 注释从联赛均值口径改为 frozen pro baseline。
- `apps/dak-studio/src/lib/dem.ts`：导出 `ExportedDemoFile` 接口，统一 `.dem` 导入的
  source 路径追踪。

## [0.3.2] — 2026-06-11

### 修复

- **2D 回放火出现延迟 7–10 秒**：exporter 此前用 `inferno_expire`（火熄灭）作为
  molotov 的 effect 事件，火在真实燃烧结束时才开始渲染。改用 `inferno_startburn`
  （起火），`inferno_expire` 单独解析并按回合+就近位置配对为 `destroyTick`，
  燃烧时长还原为真实 ~5.5–7s。**库内旧 demo 需重新导出才能看到正确时序**。
- **开局动线"最近 N 场"口径**：此前在选地图之前就按全库切最近 N 场，导致换图后
  样本不足且不是"该图最近 N 场"。现改为地图先行（直接读库条目元数据），范围按
  所选地图的最近 N 场比赛计算。
- **赛事总览数字列错位**：表头被强制左对齐而数字单元格右对齐，数字看起来漂在
  表头右侧很远。现表头与数字同向右对齐。
- **资料库导入工具条控件高低不齐**：标签输入框与按钮字号/对齐统一。

### 新增

- **2D 回放烟雾倒计时**：烟雾效果圈中央显示剩余秒数。

### 性能

- **赛事中台/排行榜/选手档案首屏提速**：跨场聚合派生产物（cohort、排行榜、
  档案、赛事洞察）持久化到 IndexedDB，资料库内容不变时重开应用直接命中缓存，
  不再重新解压解析全部 ZIP；逐场原始数据仅在查看个人洞察时懒加载。
- **批量导入**：逐场入库进度提示，场间让出主线程帧，减轻 UI 冻结感。

## [0.3.1] — 2026-06-11

### 修复

- **批量导入卡死在「解析回合事件 5%」**：PyInstaller 仅对 `demoparser2` 做
  `collect_all`，其运行时传递依赖（`pyarrow`、`polars`、`pandas`、`numpy` 等）
  大量遗漏，导致 `parse_events` 静态初始化失败后线程静默终止。`.spec` 显式全量
  `collect_all` 13 个核心包。同时 `_safe_events` 异常回退路径现记录 `WARNING`
  日志，`on_progress` 每个阶段都写日志（不再要求 10% 进度差），便于日后诊断。

## [0.3.0] — 2026-06-11

### 修复

- **打包版「导入 .dem」长时间无响应**：导出从同步阻塞的 bridge 调用改为后台任务——
  立即返回任务 id，前端每 0.5s 轮询阶段进度（解析回合/击杀/走位回放等 + 百分比 +
  已用时长 + 预计剩余），结果 ZIP 按 512KB 分块取回，单条 bridge 消息不再随文件
  大小膨胀。桌面壳现把日志写入 `userdata/studio.log`，导入是否开始、卡在哪一步
  一看便知。

### 新增

- **de_nuke / de_vertigo 双层雷达**：2D 回放与热力图支持上/下层切换；当前层实心
  显示，另一层选手以半透明幽灵态保留，道具效果与 C4 只画在所属层。
- **回合筛选器**（v0.2 query-first）：胜方阵营 / 经济类型 / 下包点 / 首杀方 /
  残局 / 多杀 3+ / 穿墙穿烟 / 结束方式 / 参与选手多维过滤回合列表。
- **统计跳回放**：回合事件行、选手回合卡片可点击，直接跳到 2D 回放对应回合与 tick。
- **2D 回放时间轴锚点**：scrubber 上方标出首杀/击杀/下包/拆包，点击跳帧。
- **回放叠加图层开关**：走位轨迹（最近 10 秒）、击杀连线（保留 3 秒）、道具可独立开关。
- **个人趋势**：ADR / KAST / FK-FD / Util/R 按比赛时间序列折线（个人实验室）。
- **Playstyle Fingerprint**：PRISM 八维风格雷达图。
- **Flash Value**：投掷数、敌我致盲秒数、净价值/颗、最严重队闪 Top（可跳回比赛）。
- **Mistake Review**：低买局首死、残局失利、死亡时间分布，每条附可点击回合证据。
- **买局质量**（比赛工作台·经济页）：两队各经济类型胜率链 + 手枪局转化率。
- **赛事总览**（赛事中台子页）：地图使用率、T/CT 胜率、手枪局 T 胜率与转化率。
- **报表导出**：比赛工作台一键导出 Markdown 比赛报告（记分板/关键回合/逐回合经济）；
  选手档案导出 Markdown 选手图卡。

### 变更

- Python 包许可证从 AGPL-3.0 统一为 MIT（与仓库根 LICENSE 一致），新增
  `THIRD-PARTY-NOTICES.md` 记录移植与改编出处。

## [0.2.0] — 2026-06-11

### 修复

- **Windows「导入 .dem」按钮报错**：`Demo/v2 ZIP(*.dem;*.zip) is not a valid file filter`。pywebview Windows 端校验过滤器标签只允许字母数字与空格，0.1.3 引入的标签含 `/` 直接抛错（macOS 不校验故未复现）。已改为合法标签 `CS2 Demo (*.dem;*.zip)`，并加兜底：过滤器仍被拒绝时退化为无过滤对话框，导入入口永远可用。

### 变更

- **资料库随应用走（Windows）**：数据从 `%APPDATA%/DAK Studio/userdata` 改为 exe 同目录 `userdata/`（便携式：直观可见、拷目录即迁移）。首次启动自动迁移旧 APPDATA 数据；目录不可写（如 Program Files）时自动回退 APPDATA。macOS 仍用 `~/Library/Application Support`（.app 内部不可写）。
- **按八模块框架重构导航**（见 docs/roadmap.md）：资料库 / 比赛工作台 / 个人实验室 / 对枪实验室 / 道具实验室 / 经济与节奏 / 赛事中台 / 教练工作台。未实现模块展示「制作中」占位页，附排期能力清单与现有替代入口。
- **开局动线归入「个人实验室」**：不再占一级入口，与选手档案以子页签并列。
- **动线地图限高**：地图不再独占视口，筛选控件与播放条同屏可见。

## [0.1.5] — 2026-06-11

### 修复

- **macOS 拖入 .dem OOM**：拖拽使用标准浏览器 drop 事件，pywebview 不注入 `pywebviewFullPath`，导致回退到字节传输将整文件读入内存。现 Studio 在 Python 端强制启用 `_dnd_state` 路径捕获，并通过新增的 `get_drop_path` API 将本机路径传回前端，拖入 .dem 走路径导出不再经过字节回退。
- **「导入 .dem」按钮无响应不报错**：原生对话框调用失败时 `importViaNativeDialog` 缺少 catch 分支，错误被静默吞没。已补全错误提示。

## [0.1.4] — 2026-06-10

### 修复

- **数据库持久化**：pywebview 默认 `private_mode=True` 导致 Windows 下 IndexedDB 存临时目录、重启丢失。现显式 `private_mode=False` + `storage_path` 落盘到 `%APPDATA%/DAK Studio/userdata/`（macOS 为 `~/Library/Application Support/DAK Studio/userdata/`）。

## [0.1.3] — 2026-06-10

### 修复

- **桌面导入按钮回归**：0.1.2 互斥替换导致原生对话框不可用时零导入途径。现改为双按钮共存（「导入 .dem」原生对话框 + 「导入 ZIP」文件选择），互不替代。
- **拖入 .dem 全平台可用**：Windows pywebview 拖入的 File 无 `pywebviewFullPath`，新增 `export_dem_bytes` API 回退字节传输，拖入不再要求文件系统路径。

### 新增

- **C4 掉落标记**：2D 回放中 C4 掉落地面后以半透明闪烁标记显示位置，直至被捡起或安放。
- **道具飞行轨迹尾迹线**：2D 回放中随播放逐帧延伸的 SVG 虚线，颜色与对应道具落点一致。

### 移除

- 回放模块入口与 Fact 栏中的「含拆弹器状态」/「无拆弹器状态」占位文案（该状态已通过玩家 token 上的 kit/c4 标签表达）。

## [0.1.2] — 2026-06-10

### 变更

- **Release 只发 DAK Studio**：不再产出 `cs2dak` 独立导出器 DMG/zip（Studio 自带 exporter bridge）。本地需纯导出器时 `PACKAGE_EXPORTER=1 bash scripts/package.sh`。
- **内置示例换为职业局**：FURIA vs Vitality de_mirage（之前为 NJU 校赛 demo）。
- **修复按钮文字换行**：CSS `white-space: nowrap` + `flex-shrink: 0`。
- **README 以 Studio 为主导重写**：下载入口优先，功能表格，管道图保留。

## [0.1.1]

### 修复

- vitest 4 根治 CI worker RPC 超时。

## [0.1.0] — 2026-06-08

### 新增

- DAK Studio 首个桌面版本：pywebview 壳 + React 前端 + Python exporter bridge。
- 资料库：IndexedDB 本地存储，导入 .dem（自动转 v2 ZIP）/ v2 ZIP，标签检索，全窗口拖拽。
- 比赛工作台：回合浏览、经济面板、武器统计、对位矩阵、地图图层、8Hz 2D 回放。
- 选手档案：个人 RR 拆解、回合事实、跨场趋势。
- 开局动线：跨场走位与道具习惯（按地图聚合）。
- 排行榜：跨场 RR/PRISM 指标对比。
- 启动时自动检测 GitHub Release 更新。

## 历史版本

[0.2.1] 为 npm 包层级的废弃 tag，未对应 Studio 桌面版本。

[0.4.2]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.4.2
[0.4.1]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.4.1
[0.4.0]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.4.0
[0.3.2]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.3.2
[0.3.1]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.3.1
[0.3.0]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.3.0
[0.2.0]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.2.0
[0.1.5]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.1.5
[0.1.4]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.1.4
[0.1.3]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.1.3
[0.1.2]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.1.2
[0.1.1]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.1.1
[0.1.0]: https://github.com/Starfie1d1272/cs2-demo-analysis-kit/releases/tag/v0.1.0
