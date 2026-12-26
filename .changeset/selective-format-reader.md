---
"@cs2dak/contract": major
"@cs2dak/core": patch
"@cs2dak/demo-io": major
"@cs2dak/cohort": major
"@cs2dak/analytics": major
"@cs2dak/presentation": major
"@cs2dak/pipeline": major
"@cs2dak/tactics": patch
---

统一使用 cs2-demo-format 6.1.0 的 3.x 选择性读取器、单文件校验和轨迹解码。必需流缺失及非标准 JSON 将报错。可选流在 ZIP 导入时独立降级，evidence 跳过可选流。

cohort-2.0 通过 provenance.sourceSchemaVersions 和逐场 sourceSchemaVersion 表示混合来源。旧 cohort-1.0 可经 seasonCohortBundleSchema.parse 迁移，逐场未知保留为 null。请从迁移结果重新生成 leaderboard-0.2。
