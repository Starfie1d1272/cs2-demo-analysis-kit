---
"@cs2dak/tactics": patch
---

修正 duel 窗口、mechanics 与 replay 回退路径的坐标解码：存储整数坐标按 `coordScale` 相乘还原游戏单位，角度继续按 `angleScale` 相除。
