# @cs2dak/demo-io

## 2.0.0

### Major Changes

- 2a886cb: 统一使用 cs2-demo-format 6.1.0 的 3.x 选择性读取器、单文件校验和轨迹解码。必需流缺失及非标准 JSON 将报错。可选流在 ZIP 导入时独立降级，evidence 跳过可选流。

  cohort-2.0 通过 provenance.sourceSchemaVersions 和逐场 sourceSchemaVersion 表示混合来源。旧 cohort-1.0 可经 seasonCohortBundleSchema.parse 迁移，逐场未知保留为 null。请从迁移结果重新生成 leaderboard-0.2。

### Minor Changes

- 0faef2f: 新增按需读取的 ReplaySource、loadReplaySourceFromZip 与 createReplaySource。工作台输出升级到 workspace-0.4，仍可读取 0.3。消费者应处理回放字段的未知值（null），不能将其解释为已观测的空集合或否定值。旧工作台需从原始 ZIP 重建才能获取逐帧观测。

  Studio 与 React 组件改用 Toolkit 共享回放和热图。HeatmapCanvas 的 onModeChange 回调还需处理 attacker 与 victim 模式。

  官方 cs2df 6.2.0 修复历史跨回合结束通知，SDK 对未可信的回合结果提供 `roundResultIssues` 和 `UntrustedRoundResultsError`，不生成错误的分析结果；原始包及可用回放保留。

### Patch Changes

- Updated dependencies [2a886cb]
- Updated dependencies [0faef2f]
- Updated dependencies [a9f39db]
  - @cs2dak/contract@4.0.0

## 1.0.3

### Patch Changes

- Updated dependencies [703541e]
- Updated dependencies [ce4fc64]
  - @cs2dak/core@5.0.0
  - @cs2dak/contract@3.0.1

## 1.0.2

### Patch Changes

- 通过 GitHub Actions OIDC 发布，生成构建来源证明并验证新增包的 Trusted Publisher 连接。

## 1.0.1

### Patch Changes

- Updated dependencies [4e34b0f]
- Updated dependencies [b681fcf]
  - @cs2dak/contract@3.0.0
  - @cs2dak/core@4.0.0
