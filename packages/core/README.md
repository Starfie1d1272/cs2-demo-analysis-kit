# @cs2dak/core

单场 canonical facts 与 QA 的唯一 owner。消费已加载的 DemoPackage，负责事件归因、基础统计、时间线和 frozen Stats facts projection。

```ts
import { normalizeDemoPackage, buildPlayerRoundPerformanceFacts } from '@cs2dak/core';

const pkg = normalizeDemoPackage(input);
const facts = buildPlayerRoundPerformanceFacts(pkg);
```

安装依赖闭包为 core、contract、`@cs2-toolkit/stats` 与 Zod。Core 生成单图冻结事实；跨图经济和 performance 聚合由 `@cs2-toolkit/stats` 执行。

- ZIP 加载由 `@cs2dak/demo-io` 提供。
- 完整分析由 `@cs2dak/pipeline.analyzeDemoPackage` 编排。
- 评分信号提取由 analytics 提供，评分由 rating 执行。
- 空间、交战和战术分析由 tactics 提供。
- 展示模型由 presentation 定义。

`assertPlayerRoundPerformanceFacts` 使用 canonical owner 的私有快照验证 supplied facts；源变化时按 owner 规则校验。它不承担外部鉴权。缺失数据保持 null，事件归因语义由本包统一维护。

## 按回合读取回放

```ts
import { loadReplaySourceFromZip } from '@cs2dak/demo-io';
import { createReplaySource } from '@cs2dak/core';

const input = await loadReplaySourceFromZip(bytes);
const source = createReplaySource(input, archiveSha256);
if (source && source.roundNumbers.length) {
  const round = source.round(source.roundNumbers[0]!);
  // 将 round、source.sourceId、source.tickrate 与对应地图校准交给回放消费者。
}
```

`createReplaySource` 也接受已加载的完整 `DemoPackage`。缺失或不可读的回放流返回 `null`。官方 cs2df model 提供玩家、回合、事件索引、列解码与版本观测。DAK 仅在调用 `round(roundNumber)` 时把这一回合投影为播放输入，并补充 canonical trade 与展示推断，不保留已解码回合。输入及与其共享的观测数组按只读使用，切换来源时应释放旧上下文。回合号不属于当前来源、同一玩家轨迹重复或网格跨入其他回合时抛出 `RangeError`。跨会话或按归档缓存时传入不可混淆的来源标识，建议使用原始 ZIP 的 SHA-256。缺省取地图与 Demo 哈希，缺哈希时仅在同一输入对象生命周期内复用本地标识。

`ReplayRoundFacts` 保留原始世界坐标、武器编码、采样网格和官方结束 tick。非末局以次局起点作为播放边界。3.0 与未识别次版本中未经确认的头盔和姿态为 `null`，冻结期装备单独存放在 `loadout`。可选射击和武器流不可用为 `null`，已读取但本回合无记录为 `[]`。道具持有列缺失为 `null`，单帧空数组沿用格式合同的“无或未知”。火点是整个生命周期的观测并集，落地拆弹器是带 `inferred: true` 的推断，地面武器只记录观测区间和上一任持有者。C4 掉落区间以重新持包的首个有效采样或后续明确事件为界，缺失的拾取事件不会补写。伤害点使用 `enemy === true` 的有效 `healthDamage`，攻击点与受击点不可互相代填。

## 回合完整性

`roundResultIssues(pkg)` 从官方 cs2df model 读取回合结果诊断，仅检查回合元数据。
当结果 tick 跨入下一回合或胜方与边别不一致时，整场结果分析通过
`UntrustedRoundResultsError` 拒绝生成，避免受错误相邻结算影响的场次进入评分、战术或
赛事聚合。原始 ZIP 与可用回放观测保留。回放 source 的 `integrityIssues` 包含错误，
未可信的 `officialEndTick` 保持 undefined，播放范围取下一回合起点或最后真实采样。
重新导出后可恢复正常分析。
