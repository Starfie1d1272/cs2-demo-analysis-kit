# @cs2dak/rating

RR / PRISM 输入输出合同与公式接线。消费已经提取的信号，不读取 Demo、地图或 canonical facts。

```ts
import { computeAccountRatings, computeIndicatorRatings } from '@cs2dak/rating';

const accountRatings = computeAccountRatings(signals);
const indicatorRatings = computeIndicatorRatings(indicators);
```

公式与冻结基线归 `@rivalhub/rival-rating`（标准编译 ESM + `.d.ts`）。本包 runtime 依赖 `@rivalhub/rival-rating` 与 `zod`。

`analytics.deriveRRSignals` 提取信号；pipeline 组织事实、空间上下文和评分调用。单场与 cohort 共用 frozen pro baseline，缺失输入保持 null。
