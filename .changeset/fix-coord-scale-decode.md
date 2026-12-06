---
"@cs2dak/tactics": patch
"@cs2dak/analytics": patch
---

修正 duel 窗口、mechanics 与 replay 回退路径的坐标解码：存储整数坐标按 `coordScale` 相乘还原游戏单位，角度继续按 `angleScale` 相除。

递增战术与选手洞察 facts 的 producer revision，让 Studio 从原始 ZIP 重建受影响的分析。
