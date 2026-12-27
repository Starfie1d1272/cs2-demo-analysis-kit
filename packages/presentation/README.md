# @cs2dak/presentation

展示合同与纯展示工具：ViewModel schema、窄 View DTO、标签、格式化、回放时钟、雷达帧合成和报告排版。结果计算由 `@cs2dak/analytics` 和领域包负责。

本包依赖 maps、Zod、Toolkit game-data 和 replay。源码、声明和安装依赖不得引入 contract、core、cohort、analytics、pipeline、rating、format 或 JSZip。

## 已有展示数据

宿主可使用 `MatchWorkspaceModel` 等展示合同，并从 `@cs2dak/react` 导入 `ScoreboardTable` 等通用组件自行组合页面。`MatchWorkspace` 整页已移到 Studio App，不再由公共 React 包导出。

公共根入口导出展示合同和 helper；`@cs2dak/presentation/models` 提供展示 schema/type 入口，`weapons`、`replay-clock`、`economy`、`radar-field` 提供按能力导入的 helper。地图角色等组件使用窄 `*View` 类型，宿主可传结构满足合同的已有数据。schema 校验展示输入的结构，不重新执行事件归因或评分。

## 需要生成展示数据

- 原始 DemoPackage：`@cs2dak/pipeline.analyzeMatchWorkspace(demoPackage)`。
- 已有同场 package、AnalysisBundle 和 canonical performance facts：`@cs2dak/analytics.buildMatchWorkspaceFromAnalysis(pkg, bundle, facts)`。

工作台模型使用 `cs2-demo-analysis-kit/workspace-0.4`，必填 `buyQuality`、`players[].roundSummary` 和 `reportHighlights`，且 `timeline[].clockSeconds` 在冻结或缺少回合时为 `null`；仍可读取 `workspace-0.3`，其冻结期头盔不代表逐帧观测。旧 `workspace-0.2` JSON 需从原始 v3 ZIP 重建。

`buildDemoViewModel(bundle, options?)`、pipeline 和 analytics 的工作台入口均接收 `DemoViewOptions`：

```ts
const options = {
  radarImageUrl: '/my-assets/de_nuke.png',
  lowerRadarImageUrl: '/my-assets/de_nuke_lower.png',
};
```

省略图片 URL 时默认 `null`。图片路径由嵌入产品提供；Studio 的相对路径在其 `src/lib/library.ts` 中组装。

文件加载、缓存、权限和持久化属于宿主。独立记分板使用窄 `ScoreboardTableRow`，`rr` / `accountRR` 可为 `null`；独立回放使用 `WorkspaceReplay` 与 `MapView`。

回放的时钟边界和采样由 `@cs2-toolkit/replay` 计算。展示包注入标准回合与 C4 时长，提供中文标签和事件文案。`WorkspaceReplayRound` 保留来源、地图与 tickrate。旧模型缺少的逐帧姿态、弹匣、地面武器和火焰点保持未知。`frame.weapon` 为展示名，`weaponKey` 为原始标识。`frame.grenades` 的空采样可能表示无道具或未知，不能用冻结期购买记录补齐。地面拆弹器由持有状态变化推断。`groundWeapons[].previousOwnerIndex` 只指前持有人。

发布合同为编译后的 ESM 与 declarations；实际 registry 可用版本以发布记录为准。地图基础坐标变换使用 `@cs2dak/maps/calibration`，空间资产独立位于 map-assets，UI 安装闭包不包含它。
