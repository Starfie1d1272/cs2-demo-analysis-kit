# @cs2dak/analytics

## 3.0.0

### Major Changes

- 2a886cb: 统一使用 cs2-demo-format 6.1.0 的 3.x 选择性读取器、单文件校验和轨迹解码。必需流缺失及非标准 JSON 将报错。可选流在 ZIP 导入时独立降级，evidence 跳过可选流。

  cohort-2.0 通过 provenance.sourceSchemaVersions 和逐场 sourceSchemaVersion 表示混合来源。旧 cohort-1.0 可经 seasonCohortBundleSchema.parse 迁移，逐场未知保留为 null。请从迁移结果重新生成 leaderboard-0.2。

- 0faef2f: 新增按需读取的 ReplaySource、loadReplaySourceFromZip 与 createReplaySource。工作台输出升级到 workspace-0.4，仍可读取 0.3。消费者应处理回放字段的未知值（null），不能将其解释为已观测的空集合或否定值。旧工作台需从原始 ZIP 重建才能获取逐帧观测。

  Studio 与 React 组件改用 Toolkit 共享回放和热图。HeatmapCanvas 的 onModeChange 回调还需处理 attacker 与 victim 模式。

  官方 cs2df 6.2.0 修复历史跨回合结束通知，SDK 对未可信的回合结果提供 `roundResultIssues` 和 `UntrustedRoundResultsError`，不生成错误的分析结果；原始包及可用回放保留。

- a9f39db: 统一回放时钟、回合边界与 C4 生命周期语义（SPEC-004 / 004.6）：
  - `@cs2dak/maps` 下沉单一 `STANDARD_ROUND_SECONDS` / `STANDARD_BOMB_SECONDS` / `formatClockSeconds` / `remainingRoundSeconds`，收敛 `lineups.ts`、`radar-field.ts`、`round-facts.ts` 与 `replay-clock.ts`。
  - `@cs2dak/core` 新增 `selectRoundBombLifecycle(events, maxPlantTick?)` 供 `pipeline`、`analytics` 与 `tactics` 共用，并排除回合后下包污染战术 `plant`/`targetSite`；`buildTimeline` 改为输出单一 `type` 判别联合的 `TimelineFact[]`，移除中文文案与硬编码 115s/40s。
  - `@cs2dak/presentation` 的 `deriveReplayClock` 区分 `cursor`（回放光标 `>=`）与 `event`（时间线/对枪 `>`，保留决胜同 tick 击杀时钟）两种模式；不再将 `cs2df` 兼作未知兜底的 `time_ran_out` 误标为 `observed`；缺 `officialEndTick` 的旧模型也通过 `defuseTick`/`explodeTick` 结束 C4 阶段；道具文案与 `effectTick` 对齐为「生效」。
  - `AnalysisBundle.timeline[].clockSeconds` 在冻结或缺少回合时保持 `null`，`@cs2dak/analytics` 与 `@cs2dak/pipeline` 按 major 变更发布。

### Patch Changes

- 8c19333: Upgrade the Toolkit dependencies to the stable 1.0.0 releases, including verified December Steam build aliases. Statistics preserve the existing performance/1 wire and facts semantics.
- Updated dependencies [b56c678]
- Updated dependencies [ddd065a]
- Updated dependencies [2a886cb]
- Updated dependencies [0faef2f]
- Updated dependencies [8c19333]
- Updated dependencies [de54eb3]
- Updated dependencies [a9f39db]
  - @cs2dak/core@6.0.0
  - @cs2dak/tactics@1.1.1
  - @cs2dak/contract@4.0.0
  - @cs2dak/cohort@4.0.0
  - @cs2dak/presentation@6.0.0
  - @cs2dak/maps@2.1.0

## 2.0.0

### Major Changes

- 703541e: 将回合与选手表现统计迁移至 `@cs2-toolkit/stats`，并移除已被替代的 `@cs2dak/tournament`。Core 与 Analytics 的冻结统计类型及公开分析模型随之切换。

### Minor Changes

- e6da5be: Expose canonical utility throwers and clutch facts in match round facets.
- 5857e3b: 提供精确选手洞察事实、武器与地图池聚合，以及流式雷达场累加。

### Patch Changes

- 7d8fe06: 修正 duel 窗口、mechanics 与 replay 回退路径的坐标解码：存储整数坐标按 `coordScale` 相乘还原游戏单位，角度继续按 `angleScale` 相除。

  递增战术与选手洞察 facts 的 producer revision，让 Studio 从原始 ZIP 重建受影响的分析。

- Updated dependencies [98c3d50]
- Updated dependencies [703541e]
- Updated dependencies [7d8fe06]
- Updated dependencies [1b635af]
- Updated dependencies [e6da5be]
- Updated dependencies [ce4fc64]
- Updated dependencies [560a572]
- Updated dependencies [d9539ee]
- Updated dependencies [765410e]
- Updated dependencies [5857e3b]
  - @cs2dak/presentation@5.0.0
  - @cs2dak/core@5.0.0
  - @cs2dak/tactics@1.1.0
  - @cs2dak/contract@3.0.1

## 1.0.2

### Patch Changes

- 通过 GitHub Actions OIDC 发布，生成构建来源证明并验证新增包的 Trusted Publisher 连接。
- Updated dependencies
  - @cs2dak/rating@1.0.2
  - @cs2dak/tactics@1.0.2
  - @cs2dak/cohort@3.0.1

## 1.0.1

### Patch Changes

- Updated dependencies [4e34b0f]
- Updated dependencies [b681fcf]
  - @cs2dak/contract@3.0.0
  - @cs2dak/core@4.0.0
  - @cs2dak/cohort@3.0.0
  - @cs2dak/maps@2.0.0
  - @cs2dak/presentation@4.0.0
  - @cs2dak/rating@1.0.1
  - @cs2dak/tactics@1.0.1
