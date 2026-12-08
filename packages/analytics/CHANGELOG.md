# @cs2dak/analytics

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
