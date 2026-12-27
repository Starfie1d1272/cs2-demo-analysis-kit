---
"@cs2dak/core": patch
---

修复击杀交易事实缓存：同一场比赛的 tickrate 改变后，重新计算六秒交易窗口，不再接受由旧 tickrate 生成的事实。
