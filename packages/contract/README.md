# @cs2dak/contract

原始 Demo 输入、基础事实与 QA 的共享 schema/type。评分、cohort、战术和展示各自拥有其领域合同。

原始格式语义来自标准编译发布的 `cs2-demo-format` 根入口、`/consumer` 及无 ZIP 依赖的 `/model`（上游 `jszip` 为可选 peer，因此安装本包不会安装 `jszip` 或启用 `/parser`）。

runtime dependencies 为 `cs2-demo-format` 与 `zod`。ZIP 加载和诊断由 `@cs2dak/demo-io` 提供；工作台与组件 props/type 从 `@cs2dak/presentation` 导入。

`ReplaySource` 是 `DemoPackage` 的回放输入子集类型，供 `@cs2dak/demo-io` 选择读取和 `@cs2dak/core` 的单回合生产器衔接。它沿用 cs2df 的原始格式和可选流语义，不填补未读取的分析输入。
