# @cs2dak/react

消费已有展示数据的 React 组件。类型由 `@cs2dak/presentation` 定义；宿主负责数据来源、导航和持久化。比赛整页组合由宿主实现。

```tsx
import { useState } from 'react';
import { DataTable, ReplayViewer } from '@cs2dak/react';
import { createReplayViewState, type TableState, type WorkspaceReplay, type MapView } from '@cs2dak/presentation';
import '@cs2dak/react/theme.css';

function Example({ replay, map }: { replay: WorkspaceReplay; map: MapView }) {
  const [table, setTable] = useState<TableState>({ sort: { key: 'name', direction: 'asc' }, page: 0 });
  const [view, setView] = useState(() => createReplayViewState(replay, map));
  return <><DataTable rows={[{ name: 'A' }]} columns={[{ key: 'name', label: 'Name', sortable: true, sortValue: r => r.name }]} rowKey={r => r.name} state={table} onStateChange={setTable} />
    <ReplayViewer replay={replay} map={map} state={view} onStateChange={setView} /></>;
}
```

独立入口使用相同合同：

```tsx
import { ReplayViewer } from '@cs2dak/react/replay';
import { DataTable } from '@cs2dak/react/table';
// 宿主按上例持有 state / onStateChange。
```

`@cs2dak/presentation` 和 `@cs2dak/presentation/models` 均导出轻量状态和规范化 helper。导航快照应将 `playing` 设为 false。原始 DemoPackage 可由宿主调用 `@cs2dak/pipeline.analyzeMatchWorkspace` 构造模型；UI 不依赖分析包。回放默认从 `MapView` 的 URL 加载底图。宿主也可以传入 Toolkit 的 `assetProvider` 和 `verifiedAssets`。需要单独构造 URL 素材绑定时，可从 `@cs2dak/react/replay` 导入 `createUrlRadarAssetBinding`。参见 [迁移指南](../../docs/migrations/react-controlled-state.md)。

运行时依赖 presentation、maps、lucide-react、Toolkit game-data、radar 和 replay。React 和 React DOM 为 peer。回放使用 WebGL 2，地图标定来自 maps/calibration。

`ReplayViewer` 使用 `@cs2-toolkit/replay` 构建当前回合采样器和播放时钟。界面仅在已观测时显示弹匣与姿态，地面 `kit?` 是推断区间。`HeatmapCanvas` 使用 `@cs2-toolkit/replay/heatmap` 绘制。可选 `damagePoints` 按 `attacker` 和 `victim` 分别传入造成伤害与受到伤害的位置、该端选手与阵营，按有效敌方生命伤害加权。未提供时仅显示原有三种热图。
