# @cs2dak/cohort

对已经提取的选手行进行跨场归并、RR / PRISM 聚合与结果整形。

```ts
import { buildSeasonCohortFromRows } from '@cs2dak/cohort';

const cohort = buildSeasonCohortFromRows(rows, { identityMap });
```

本包自持 `SeasonCohortFactRow` / `SeasonCohortBundle` 等窄合同，runtime 仅依赖 rating 与 Zod。输入已有行时无需安装 Core、Demo loader、地图资产或战术计算。

从原始 DemoPackage 集合生成 cohort 使用 `@cs2dak/pipeline.buildSeasonCohort`。战术聚类属于 `@cs2dak/tactics`；透明回合经济与选手表现跨图聚合属于 `@cs2-toolkit/stats`。

每场输入行携带 `sourceSchemaVersion`。cohort-2.0 的 `provenance.matches` 逐场记录该值，`sourceSchemaVersions` 列出排序去重的已知版本。旧行缺失的版本记为 null。同场存在矛盾的版本时拒绝聚合。

读取持久化结果时先调用 `seasonCohortBundleSchema.parse(value)`。cohort-1.0 的单一版本声明只保留在汇总列表，历史逐场来源无法还原，均记为 null。排行榜展示模型同步升级至 leaderboard-0.2，可从迁移后的 cohort 重新生成。
