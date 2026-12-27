# @cs2dak/react

## 4.0.0

### Major Changes

- 0faef2f: 新增按需读取的 ReplaySource、loadReplaySourceFromZip 与 createReplaySource。工作台输出升级到 workspace-0.4，仍可读取 0.3。消费者应处理回放字段的未知值（null），不能将其解释为已观测的空集合或否定值。旧工作台需从原始 ZIP 重建才能获取逐帧观测。

  Studio 与 React 组件改用 Toolkit 共享回放和热图。HeatmapCanvas 的 onModeChange 回调还需处理 attacker 与 victim 模式。

  官方 cs2df 6.2.0 修复历史跨回合结束通知，SDK 对未可信的回合结果提供 `roundResultIssues` 和 `UntrustedRoundResultsError`，不生成错误的分析结果；原始包及可用回放保留。

### Patch Changes

- 8c19333: Upgrade the Toolkit dependencies to the stable 1.0.0 releases, including verified December Steam build aliases. Statistics preserve the existing performance/1 wire and facts semantics.
- a9f39db: 统一回放时钟、回合边界与 C4 生命周期语义（SPEC-004 / 004.6）：
  - `@cs2dak/maps` 下沉单一 `STANDARD_ROUND_SECONDS` / `STANDARD_BOMB_SECONDS` / `formatClockSeconds` / `remainingRoundSeconds`，收敛 `lineups.ts`、`radar-field.ts`、`round-facts.ts` 与 `replay-clock.ts`。
  - `@cs2dak/core` 新增 `selectRoundBombLifecycle(events, maxPlantTick?)` 供 `pipeline`、`analytics` 与 `tactics` 共用，并排除回合后下包污染战术 `plant`/`targetSite`；`buildTimeline` 改为输出单一 `type` 判别联合的 `TimelineFact[]`，移除中文文案与硬编码 115s/40s。
  - `@cs2dak/presentation` 的 `deriveReplayClock` 区分 `cursor`（回放光标 `>=`）与 `event`（时间线/对枪 `>`，保留决胜同 tick 击杀时钟）两种模式；不再将 `cs2df` 兼作未知兜底的 `time_ran_out` 误标为 `observed`；缺 `officialEndTick` 的旧模型也通过 `defuseTick`/`explodeTick` 结束 C4 阶段；道具文案与 `effectTick` 对齐为「生效」。
  - `AnalysisBundle.timeline[].clockSeconds` 在冻结或缺少回合时保持 `null`，`@cs2dak/analytics` 与 `@cs2dak/pipeline` 按 major 变更发布。
- Updated dependencies [2a886cb]
- Updated dependencies [0faef2f]
- Updated dependencies [8c19333]
- Updated dependencies [a9f39db]
  - @cs2dak/presentation@6.0.0
  - @cs2dak/maps@2.1.0

## 3.0.0

### Major Changes

- 57f1632: Make SeasonLeaderboard view and table sorting controlled. Supply viewKey, tableState, onViewKeyChange, and onTableStateChange; reset sorting to the selected view’s default when changing view.
- 560a572: Make DataTable and ReplayViewer controlled; remove MatchWorkspace, MatchWorkspaceProps, ReplayTarget, legacy replay/table state props, and STUDIO_TABLE_CLASSES. See docs/migrations/react-controlled-state.md. Presentation adds lightweight state contracts and normalization helpers.

### Minor Changes

- d9539ee: 允许宿主保存和恢复雷达覆盖场的模式、时间和地图层级。
- 186f3fa: Expose DataTable sorting and the map-role table sort accessors so consumers can project the complete displayed results using the same ordering.
- 765410e: 增加地图标记展示合同和可复用标记画布。

### Patch Changes

- f2e32e9: Correct string sort direction and make sortable table headers keyboard accessible.
- 66336b2: 地图标记提供可见选中状态和可读标签；只读画布不再显示无法操作的标记按钮。
- 02401ac: 更新 lucide-react 至 1.86.0。
- 3e46af1: 覆盖场样本数使用适用于全部经济条件的“回合”标签。
- Updated dependencies [98c3d50]
- Updated dependencies [e6da5be]
- Updated dependencies [560a572]
- Updated dependencies [d9539ee]
- Updated dependencies [765410e]
  - @cs2dak/presentation@5.0.0

## 2.0.0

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

- Updated dependencies [4e34b0f]
- Updated dependencies [b681fcf]
  - @cs2dak/maps@2.0.0
  - @cs2dak/presentation@4.0.0

## 1.1.3

### Patch Changes

- 31b461f: 公共包统一发布编译后的 ESM 与 declarations，保留既有 root/subpath API；React theme.css 继续公开并保留 CSS side effect。移除 tournament 发布产物中的测试文件，保持零 runtime dependency。真实 tgz 的逐包 Node ESM、strict NodeNext 与完整传递依赖 consumer gate 在 CI/publish 前执行；不修改分析算法、稳定身份或 UI。

  在 DAK build 中将精确的 cs2-demo-format@3.1.0 / @rivalhub/rival-rating@0.3.0 原版 registry 源码生成 ESM dependency 模块，仅重写 DAK 生成 JS 的依赖路径；保留模块身份、上游唯一语义 owner 与 MIT notices，声明引用相同精确版本。附源码哈希/原包 integrity/许可证 provenance，消除上游 source-only npm 入口造成的 Node 闭包阻塞，不修改原分析公式或 schema。

- b1a9523: 共享 schema 升级到 Zod 4，保持原有稀疏指标字典与字段校验行为；使用新版稳定运行依赖，并验证分析、赛事与界面合同。
- Updated dependencies [770c4c4]
- Updated dependencies [eaca7aa]
- Updated dependencies [ec2fbb0]
- Updated dependencies [770c4c4]
- Updated dependencies [31b461f]
- Updated dependencies [a4c0760]
- Updated dependencies [b1a9523]
  - @cs2dak/presentation@3.0.0
  - @cs2dak/maps@1.1.0
  - @cs2dak/contract@2.0.0

## 1.1.2

### Patch Changes

- Updated dependencies [3a3307b]
  - @cs2dak/presentation@2.1.1

## 1.1.1

### Patch Changes

- Updated dependencies [532faf7]
  - @cs2dak/presentation@2.1.0

## 1.1.0

### Minor Changes

- c037715: 新增 `PlayerMapRoleProfilePanel` 与 `TeamMapRoleMatrixPanel` 纯展示组件，复用 DataTable、MetricInfo、EvidenceLink 与 EmptyState 展示倾向分、观察性职责与位置 concentration。
- 5ed968a: 以 callout 倾向和默认站位为唯二静态地图语义，新增时间化战术空间内核、开局模式与跨回合战术聚类接口，并删除旧静态 contested/advanced 角色判断。统一回放回合边界与四阶段比赛时钟，支持按调用方设置 1:55/1:35 初始定位。
- 8c75daa: 分离开局默认职责窗口与全回合移动事实，补充经济资格、有效轨迹 AWP、开局队形、可观测 Support、完整比赛覆盖、样本加权角色、逐侧职责、地图候选审阅和产品中立位置显示。

### Patch Changes

- Updated dependencies [3982a44]
- Updated dependencies [91b33c8]
- Updated dependencies [5a97456]
- Updated dependencies [3356aec]
- Updated dependencies [b0544b1]
- Updated dependencies [acb000b]
- Updated dependencies [3030168]
- Updated dependencies [5ed968a]
- Updated dependencies [b5b67ec]
- Updated dependencies [8c75daa]
  - @cs2dak/maps@1.0.0
  - @cs2dak/presentation@2.0.0
  - @cs2dak/contract@1.1.0

## 1.0.0

### Major Changes

- d7ef15b: Establish strict module boundaries for the v2-only analysis pipeline.

  - Move view models, labels, and workspace composition into `@cs2dak/presentation`.
  - Add deterministic analysis and cohort provenance contracts.
  - Remove v1 normalization and obsolete React exports.
  - Keep leaderboard ordering outside cohort aggregation.

### Patch Changes

- Updated dependencies [d7ef15b]
- Updated dependencies [6bdce64]
  - @cs2dak/contract@1.0.0
  - @cs2dak/presentation@1.0.0
