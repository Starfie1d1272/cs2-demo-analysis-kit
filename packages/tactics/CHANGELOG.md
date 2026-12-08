# @cs2dak/tactics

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
