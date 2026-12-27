# @cs2dak/core

## 6.0.0

### Major Changes

- a9f39db: 统一回放时钟、回合边界与 C4 生命周期语义（SPEC-004 / 004.6）：
  - `@cs2dak/maps` 下沉单一 `STANDARD_ROUND_SECONDS` / `STANDARD_BOMB_SECONDS` / `formatClockSeconds` / `remainingRoundSeconds`，收敛 `lineups.ts`、`radar-field.ts`、`round-facts.ts` 与 `replay-clock.ts`。
  - `@cs2dak/core` 新增 `selectRoundBombLifecycle(events, maxPlantTick?)` 供 `pipeline`、`analytics` 与 `tactics` 共用，并排除回合后下包污染战术 `plant`/`targetSite`；`buildTimeline` 改为输出单一 `type` 判别联合的 `TimelineFact[]`，移除中文文案与硬编码 115s/40s。
  - `@cs2dak/presentation` 的 `deriveReplayClock` 区分 `cursor`（回放光标 `>=`）与 `event`（时间线/对枪 `>`，保留决胜同 tick 击杀时钟）两种模式；不再将 `cs2df` 兼作未知兜底的 `time_ran_out` 误标为 `observed`；缺 `officialEndTick` 的旧模型也通过 `defuseTick`/`explodeTick` 结束 C4 阶段；道具文案与 `effectTick` 对齐为「生效」。
  - `AnalysisBundle.timeline[].clockSeconds` 在冻结或缺少回合时保持 `null`，`@cs2dak/analytics` 与 `@cs2dak/pipeline` 按 major 变更发布。

### Minor Changes

- 0faef2f: 新增按需读取的 ReplaySource、loadReplaySourceFromZip 与 createReplaySource。工作台输出升级到 workspace-0.4，仍可读取 0.3。消费者应处理回放字段的未知值（null），不能将其解释为已观测的空集合或否定值。旧工作台需从原始 ZIP 重建才能获取逐帧观测。

  Studio 与 React 组件改用 Toolkit 共享回放和热图。HeatmapCanvas 的 onModeChange 回调还需处理 attacker 与 victim 模式。

  官方 cs2df 6.2.0 修复历史跨回合结束通知，SDK 对未可信的回合结果提供 `roundResultIssues` 和 `UntrustedRoundResultsError`，不生成错误的分析结果；原始包及可用回放保留。

### Patch Changes

- b56c678: 复用单场分析的回合与选手经济索引。工作台内部生成的事实直接供分析使用，对外传入的事实继续校验。
- 2a886cb: 统一使用 cs2-demo-format 6.1.0 的 3.x 选择性读取器、单文件校验和轨迹解码。必需流缺失及非标准 JSON 将报错。可选流在 ZIP 导入时独立降级，evidence 跳过可选流。

  cohort-2.0 通过 provenance.sourceSchemaVersions 和逐场 sourceSchemaVersion 表示混合来源。旧 cohort-1.0 可经 seasonCohortBundleSchema.parse 迁移，逐场未知保留为 null。请从迁移结果重新生成 leaderboard-0.2。

- 8c19333: Upgrade the Toolkit dependencies to the stable 1.0.0 releases, including verified December Steam build aliases. Statistics preserve the existing performance/1 wire and facts semantics.
- de54eb3: 修复击杀交易事实缓存：同一场比赛的 tickrate 改变后，重新计算六秒交易窗口，不再接受由旧 tickrate 生成的事实。
- Updated dependencies [2a886cb]
- Updated dependencies [0faef2f]
- Updated dependencies [a9f39db]
  - @cs2dak/contract@4.0.0

## 5.0.0

### Major Changes

- 703541e: 将回合与选手表现统计迁移至 `@cs2-toolkit/stats`，并移除已被替代的 `@cs2dak/tournament`。Core 与 Analytics 的冻结统计类型及公开分析模型随之切换。

### Patch Changes

- Updated dependencies [ce4fc64]
  - @cs2dak/contract@3.0.1

## 4.0.0

### Major Changes

- 4e34b0f: 按基础事实、评分、跨场画像、地图算法与资产、战术、展示和执行编排重划公共边界；删除迁出的旧入口。

  - contract 只保留原始输入与基础事实合同；展示合同归 presentation，评分合同归 rating，跨场合同归 cohort，战术合同归 tactics，组合 AnalysisBundle 归 analytics。
  - core 保留 canonical facts/QA/frozen Tournament projection。ZIP loader 与诊断改从新包 demo-io 导入；空间、交战和聚类改从新包 tactics 导入；analyzeDemoPackage 改从 pipeline 导入。
  - 新包 rating 消费已提取信号并接线原版 RR/PRISM。analytics 派生信号；cohort 保留 buildSeasonCohortFromRows，原始 Demo 的 buildSeasonCohort 改从 pipeline 导入。
  - maps 只发布算法。getMapZones/getMapRoutes/getMapNav 与 callout-grid-node/callout-grid-browser/tri-assets 入口迁至新包 map-assets；buildRadarFieldGrid 接收 CompactNav 输入。
  - format 与原版 rival-rating 是精确 build-only 依赖；发布原源编译的 JS 和完整声明，保留源哈希、声明哈希、许可证与 provenance，消费者不安装上游源码包。
  - presentation 的领域计算移 analytics；删除 tournament-compat 和 buildMatchWorkspaceModel，原始 Demo 工作台入口为 pipeline.analyzeMatchWorkspace，已有结果入口为 analytics.buildMatchWorkspaceFromAnalysis。
  - React 提供 scoreboard/table/replay 子入口。独立回放只接 WorkspaceReplay/MapView；记分板使用窄 ScoreboardTableRow，rr/accountRR 可为 null。
  - workspace-0.2 必填 buyQuality、players.roundSummary、reportHighlights；地图图片 URL 由宿主通过 DemoViewOptions 注入，默认 null。
  - UI、基础事实与 cohort 的安装/声明闭包分别隔离分析执行、评分/地图以及 Demo/地图输入。

### Patch Changes

- b681fcf: 从击杀事件重派生六秒同队补枪，隔离旧 ZIP 的错误标记，统一回合统计、KAST、武器统计、空间豁免与回放展示；Core analysisVersion 升至 1.0.5，已有 ZIP 可直接重建事实。
- Updated dependencies [4e34b0f]
  - @cs2dak/contract@3.0.0

## 3.0.0

### Major Changes

- 0166078: 删除已完成迁移的 playerStats 旧口径对照、assertPlayerStatsParity/findPlayerStatsParityMismatches 公开 API 与专用 openingParity 元数据；新分析不再输出旧 parity 诊断。canonical FK/FD 保持首个有效敌对击杀的成对 opening-duel 定义，新增复用单一 Core owner 私有快照的 supplied facts 校验（结构、身份、覆盖、守恒及 opening 配对，不维护第二套事件计算器），保留真实源 QA、playerStats 合同读取和 collateral 观察字段。历史 ZIP/Evidence 不改写，历史诊断仍可安全读取。analysisVersion 升为 1.0.4，semantic profile 保持 dak-stable/3。

### Minor Changes

- 770c4c4: 将单图 frozen Tournament economy/performance 数据投影收口到现有 Core，显示队名与昵称不再决定身份；Presentation 保留显示包装并直接消费同一投影。

  兼容性变化：手写 TournamentFacts 必须提供完整 stable team/player IDs；两个不同 ID 的同名队伍不再隐式合并。相同 ID 改名仍归并。未绑定本地 Demo 使用 match-scoped 观察身份；Studio 派生缓存需要本地回填。

- 0296acf: 公开 richKillDiagnostics 计数与能力原因，与现有 richKills 可用性共用唯一判断，保持空事件和部分能力语义不变。

### Patch Changes

- 126f3af: 保留可选输入的缺失、主动跳过、损坏及读取失败诊断；上传阵容和目标选择的降级路径保留脱敏原因，诊断不改变解析、匹配或证据统计。

  JSON 解析诊断仅保留异常类别、固定原因类别与安全数字位置，不保留原文摘录、token 字符或异常链。

- 31b461f: 公共包统一发布编译后的 ESM 与 declarations，保留既有 root/subpath API；React theme.css 继续公开并保留 CSS side effect。移除 tournament 发布产物中的测试文件，保持零 runtime dependency。真实 tgz 的逐包 Node ESM、strict NodeNext 与完整传递依赖 consumer gate 在 CI/publish 前执行；不修改分析算法、稳定身份或 UI。

  在 DAK build 中将精确的 cs2-demo-format@3.1.0 / @rivalhub/rival-rating@0.3.0 原版 registry 源码生成 ESM dependency 模块，仅重写 DAK 生成 JS 的依赖路径；保留模块身份、上游唯一语义 owner 与 MIT notices，声明引用相同精确版本。附源码哈希/原包 integrity/许可证 provenance，消除上游 source-only npm 入口造成的 Node 闭包阻塞，不修改原分析公式或 schema。

- a4c0760: 新增窄范围 Evidence QA 与 Tournament 适配入口，供共享 RivalHub 上传客户端使用。
- b1a9523: 共享 schema 升级到 Zod 4，保持原有稀疏指标字典与字段校验行为；使用新版稳定运行依赖，并验证分析、赛事与界面合同。
- Updated dependencies [eaca7aa]
- Updated dependencies [ec2fbb0]
- Updated dependencies [770c4c4]
- Updated dependencies [31b461f]
- Updated dependencies [b1a9523]
  - @cs2dak/maps@1.1.0
  - @cs2dak/contract@2.0.0
  - @cs2dak/tournament@1.1.2

## 2.0.2

### Patch Changes

- 3a3307b: 统一 `dak-stable/3` 的赛事 offensive kill credit 为 enemy-player kill，排除 teamkill 对 K、HS、trade、multi-kill、KAST 和 weapon buckets 的污染，并为已知的 v3 `playerStats` 语义差异保留逐字段 parity 警告。

## 2.0.1

### Patch Changes

- 532faf7: 收口 Core canonical player-round performance facts，并补齐冻结赛事事实的透明 Player / Team / Map performance analytics；所有 rate 保留 numerator/denominator，支持 overall/T/CT 与 identity-safe 跨图聚合。同步将 Core parity QA 纳入 Evidence 生成门禁，并失效旧 derived cache，避免旧语义继续进入确认数据链路。

## 2.0.0

### Major Changes

- 3982a44: 将默认位置语义从 `DefaultAnchor` 统一迁移为 `DefaultPositionGroup`，更新地图查询、战术 facts、跨场聚类和展示标签的公共字段与 API；保留既有七图 callout 归并内容，不提供旧命名兼容 alias。

### Minor Changes

- bda7474: 新增 `extractMatchMapIntelligenceFacts` 与共享 tactical 的组合 facade：从 v3 `DemoPackage` 输出紧凑的逐回合位置、队形、delayed convergence 和 AWP 观测事实；缺失 replay、nav、callout 或 shots 时保留明确 availability 与 null/unknown 状态，原始 replay frame 与末帧保枪近似不进入公共 API。
- 5a97456: 新增 CT player-round 轮转事实合同与提取器，记录开局责任位、接触区域、稳定跨区离位、同 tick 竞争名次、留守覆盖和死亡截尾；保留有符号接触时差与 `null/false` 语义，不生成 Anchor/Rotator 角色标签。
- 5ed968a: 以 callout 倾向和默认站位为唯二静态地图语义，新增时间化战术空间内核、开局模式与跨回合战术聚类接口，并删除旧静态 contested/advanced 角色判断。统一回放回合边界与四阶段比赛时钟，支持按调用方设置 1:55/1:35 初始定位。
- 8c75daa: 分离开局默认职责窗口与全回合移动事实，补充经济资格、有效轨迹 AWP、开局队形、可观测 Support、完整比赛覆盖、样本加权角色、逐侧职责、地图候选审阅和产品中立位置显示。

### Patch Changes

- Updated dependencies [3982a44]
- Updated dependencies [91b33c8]
- Updated dependencies [5a97456]
- Updated dependencies [3356aec]
- Updated dependencies [b0544b1]
- Updated dependencies [acb000b]
- Updated dependencies [5ed968a]
- Updated dependencies [8c75daa]
  - @cs2dak/maps@1.0.0
  - @cs2dak/contract@1.1.0

## 1.0.0

### Major Changes

- d7ef15b: Establish strict module boundaries for the v2-only analysis pipeline.

  - Move view models, labels, and workspace composition into `@cs2dak/presentation`.
  - Add deterministic analysis and cohort provenance contracts.
  - Remove v1 normalization and obsolete React exports.
  - Keep leaderboard ordering outside cohort aggregation.

### Minor Changes

- 6bdce64: 提炼 RivalHub 可复用统计能力：新增队伍 T/CT 胜率、丰富逐武器击杀画像，并在选手与队伍展示模型中输出对应摘要。

### Patch Changes

- Updated dependencies [d7ef15b]
- Updated dependencies [6bdce64]
  - @cs2dak/contract@1.0.0
