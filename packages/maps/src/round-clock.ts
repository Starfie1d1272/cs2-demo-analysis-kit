/** CS2 竞技模式标准回合时长（秒，freeze 结束后）。 */
export const STANDARD_ROUND_SECONDS = 115;

/** CS2 竞技模式标准 C4 引信时长（秒，不含爆破判定延迟）。 */
export const STANDARD_BOMB_SECONDS = 40;

/** 将倒计时秒数格式化为 M:SS（向上取整，避免 1:60 进位错误）。 */
export function formatClockSeconds(seconds: number): string {
  const safe = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

/** 按给定总时长计算自 freezeEndTick 起剩余秒数（无效 tickrate 回退至 64）。 */
export function remainingRoundSeconds(
  tick: number,
  freezeEndTick: number,
  tickrate: number,
  durationSeconds: number = STANDARD_ROUND_SECONDS,
): number {
  const safeTickrate = Number.isFinite(tickrate) && tickrate > 0 ? tickrate : 64;
  return Math.max(0, durationSeconds - (tick - freezeEndTick) / safeTickrate);
}
