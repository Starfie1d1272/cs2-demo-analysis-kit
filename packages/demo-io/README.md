# @cs2dak/demo-io

将 `cs2-demo-format/3.x` ZIP 字节加载为标准化 `DemoPackage`。本包负责 DAK 的选流策略和诊断投影。cs2-demo-format/parser 的 `openDemoPackage(...).readModel(keys)` 负责解压与单文件校验，官方 `/model` 提供跨文件引用检查。jszip 仅用于满足 parser 的可选 peer 依赖。

## 公开入口

`@cs2dak/demo-io` 导出：

| API | 用途 |
|---|---|
| `loadDemoManifestFromZip(bytes)` | 校验 manifest 及必需文件存在性，不解压数据流 |
| `loadDemoPackageFromZip(bytes, options?)` | 解压必需数据及选定的可选流，返回标准化 DemoPackage |
| `loadReplaySourceFromZip(bytes, { onDiagnostic }?)` | 为单图回放选择读取必需事实及 replay、shots、weapons，返回 `ReplaySource` |
| `jsonParseFailureCause(error)` | 将 JSON 异常投影为有限类别与位置诊断 |

以上 loader 接受 `ArrayBuffer` 或 `Uint8Array`。公开类型包括 `DemoManifest`、`DemoPackageLoadOptions`、`DemoPackageLoadProfile`、`OptionalInputDiagnostic` 和 `JsonParseFailureCause`。

```ts
import { readFile } from "node:fs/promises";
import { loadDemoPackageFromZip } from "@cs2dak/demo-io";

const pkg = await loadDemoPackageFromZip(await readFile("match.zip"), {
  profile: "full",
  onDiagnostic(diagnostic) {
    console.warn(diagnostic.code, diagnostic.stage, diagnostic.message);
  },
});
```

`full` 是默认 profile，读取 replay、shots 和 duels 等可选流。`evidence` 只读取事实生产需要的文件，跳过这些可选流。必需文件缺失或无效会拒绝加载；可选流缺失、读取失败、JSON 解析失败、列或玩家引用无效会生成诊断并降级。诊断回调异常不会中断这类降级。

回放入口不解压 playerStats、blinds、clutches 和 duels。cs2df 仍校验归档目录，并完整读取选定文件。按回合的轨迹、射击和投射物解码由 `@cs2dak/core` 的 `createReplaySource` 通过 cs2df model 消费。可选流的缺失与损坏均保持未提供状态，通过 `onDiagnostic` 区分原因。

浏览器调用方可直接传入 `File.arrayBuffer()`；文件选择、磁盘读取和后续分析由调用方编排。`onDiagnostic` 的 `cause` 可能来自底层读取异常，写入日志前应由产品现有诊断器处理。
