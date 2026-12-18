---
"@cs2dak/contract": major
"@cs2dak/core": major
"@cs2dak/presentation": major
"@cs2dak/analytics": minor
"@cs2dak/pipeline": minor
"@cs2dak/react": patch
---

统一回放时钟与时间线语义（SPEC-004 / 004.6）：`presentation/src/replay-clock.ts` 作为唯一时钟推导与时间线展示文案 owner，优先采用观测时长（`time_ran_out` 回合结束、`explodeTick` 爆炸间隔），无法确定时显式标记 `durationSource: 'standard'`；`core/src/timeline.ts` 仅输出结构化 `TimelineFact[]`，不再包含中文展示文案或硬编码 115s/40s 倒计时；`TimelineEvent.clockSeconds` 在冻结或缺少回合上下文时保持 `null`。
