# @cs2dak/tactics

## 1.1.1

### Patch Changes

- ddd065a: 提取投掷点位时，同一回合的选手轨迹只解码一次，保留原有取帧与缺失值规则。
- 2a886cb: 统一使用 cs2-demo-format 6.1.0 的 3.x 选择性读取器、单文件校验和轨迹解码。必需流缺失及非标准 JSON 将报错。可选流在 ZIP 导入时独立降级，evidence 跳过可选流。

  cohort-2.0 通过 provenance.sourceSchemaVersions 和逐场 sourceSchemaVersion 表示混合来源。旧 cohort-1.0 可经 seasonCohortBundleSchema.parse 迁移，逐场未知保留为 null。请从迁移结果重新生成 leaderboard-0.2。

- a9f39db: 统一回放时钟、回合边界与 C4 生命周期语义（SPEC-004 / 004.6）：
  - `@cs2dak/maps` 下沉单一 `STANDARD_ROUND_SECONDS` / `STANDARD_BOMB_SECONDS` / `formatClockSeconds` / `remainingRoundSeconds`，收敛 `lineups.ts`、`radar-field.ts`、`round-facts.ts` 与 `replay-clock.ts`。
  - `@cs2dak/core` 新增 `selectRoundBombLifecycle(events, maxPlantTick?)` 供 `pipeline`、`analytics` 与 `tactics` 共用，并排除回合后下包污染战术 `plant`/`targetSite`；`buildTimeline` 改为输出单一 `type` 判别联合的 `TimelineFact[]`，移除中文文案与硬编码 115s/40s。
  - `@cs2dak/presentation` 的 `deriveReplayClock` 区分 `cursor`（回放光标 `>=`）与 `event`（时间线/对枪 `>`，保留决胜同 tick 击杀时钟）两种模式；不再将 `cs2df` 兼作未知兜底的 `time_ran_out` 误标为 `observed`；缺 `officialEndTick` 的旧模型也通过 `defuseTick`/`explodeTick` 结束 C4 阶段；道具文案与 `effectTick` 对齐为「生效」。
  - `AnalysisBundle.timeline[].clockSeconds` 在冻结或缺少回合时保持 `null`，`@cs2dak/analytics` 与 `@cs2dak/pipeline` 按 major 变更发布。
- Updated dependencies [b56c678]
- Updated dependencies [2a886cb]
- Updated dependencies [0faef2f]
- Updated dependencies [8c19333]
- Updated dependencies [de54eb3]
- Updated dependencies [a9f39db]
  - @cs2dak/core@6.0.0
  - @cs2dak/contract@4.0.0
  - @cs2dak/maps@2.1.0
  - @cs2dak/map-assets@1.0.3

## 1.1.0

### Minor Changes

- 1b635af: 公开单场投掷观察和紧凑事实分析入口；缺失的回放姿态保持未知。
- 5857e3b: 提供精确选手洞察事实、武器与地图池聚合，以及流式雷达场累加。

### Patch Changes

- 7d8fe06: 修正 duel 窗口、mechanics 与 replay 回退路径的坐标解码：存储整数坐标按 `coordScale` 相乘还原游戏单位，角度继续按 `angleScale` 相除。

  递增战术与选手洞察 facts 的 producer revision，让 Studio 从原始 ZIP 重建受影响的分析。

- Updated dependencies [703541e]
- Updated dependencies [ce4fc64]
  - @cs2dak/core@5.0.0
  - @cs2dak/contract@3.0.1

## 1.0.2

### Patch Changes

- 通过 GitHub Actions OIDC 发布，生成构建来源证明并验证新增包的 Trusted Publisher 连接。
- Updated dependencies
  - @cs2dak/map-assets@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [4e34b0f]
- Updated dependencies [b681fcf]
  - @cs2dak/contract@3.0.0
  - @cs2dak/core@4.0.0
  - @cs2dak/maps@2.0.0
  - @cs2dak/map-assets@1.0.1
