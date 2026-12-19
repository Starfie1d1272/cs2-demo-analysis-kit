import {
  STANDARD_BOMB_SECONDS,
  STANDARD_ROUND_SECONDS,
  formatClockSeconds,
  remainingRoundSeconds,
} from '@cs2dak/maps';
import type { Side, TeamKey } from './models/primitives.js';
import type { ReplayClockDurationSource, TimelineEvent } from './models/summary.js';
import type { WorkspaceReplayRound } from './models/workspace.js';

export { STANDARD_BOMB_SECONDS, STANDARD_ROUND_SECONDS, formatClockSeconds };

export type ReplayClockPhase = 'freeze' | 'round' | 'bomb' | 'round-end';
export type ReplayClockMode = 'cursor' | 'event';
export type { ReplayClockDurationSource };

export interface ReplayClockRound {
  freezeEndTick: number;
  officialEndTick?: number;
  targetEndTick?: number;
  bomb: {
    plantTick: number;
    defuseTick: number | null;
    explodeTick: number | null;
  } | null;
}

export interface ReplayClockState {
  phase: ReplayClockPhase;
  label: string;
  secondsRemaining: number | null;
  display: string;
  durationSource: ReplayClockDurationSource | null;
}

interface BaseTimelineFactInput {
  id: string;
  roundNumber: number;
  tick: number;
  timeSeconds: number;
  teamKey: TeamKey | null;
}

export type TimelineFactLabelInput =
  | { type: 'kill'; detail: { killerName: string | null; victimName: string } }
  | { type: 'bomb'; detail: { action: string; actorName: string | null; site: 'a' | 'b' | null } }
  | { type: 'grenade'; detail: { grenadeType: string; throwerName: string } }
  | { type: 'round-end'; detail: { winnerSide: Side; endReason: string } };

export type TimelineFactInput = BaseTimelineFactInput & TimelineFactLabelInput;

function safeClockTickrate(tickrate: number): number {
  return Number.isFinite(tickrate) && tickrate > 0 ? tickrate : 64;
}

function roundClockSeconds(seconds: number): number {
  return Math.round(seconds * 100) / 100;
}

function isPastBoundary(currentTick: number, boundaryTick: number, mode: ReplayClockMode): boolean {
  return mode === 'event' ? currentTick > boundaryTick : currentTick >= boundaryTick;
}

function observedBombResolutionTick(bomb: ReplayClockRound['bomb']): number | null {
  if (!bomb) return null;
  const candidates = [bomb.defuseTick, bomb.explodeTick].filter(
    (tick): tick is number => tick != null && Number.isFinite(tick) && tick >= bomb.plantTick,
  );
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

/**
 * Derive match clock state for a tick using observed round/bomb boundaries:
 * - `mode: 'cursor'` (default, replay scrubber): transitions to `round-end` at `>=` the end boundary.
 * - `mode: 'event'` (timeline / duels): transitions to `round-end` strictly at `>`, preserving
 *   the clock on decisive same-tick kills, defusals, and explosions.
 * - Freeze phase: no countdown (`secondsRemaining: null`, `durationSource: null`).
 * - Post-round: observed transition window toward `targetEndTick` (or `0` when omitted).
 *   When `officialEndTick` is absent on legacy models, a valid `defuseTick`/`explodeTick`
 *   also closes the active bomb phase.
 * - Bomb phase (`currentTick >= plantTick`): observed `explodeTick - plantTick` when available;
 *   otherwise explicit standard C4 approximation (`STANDARD_BOMB_SECONDS`, `durationSource: 'standard'`).
 *   Early defusal ticks are never treated as total fuse duration.
 * - Active round phase: always uses `STANDARD_ROUND_SECONDS` (`durationSource: 'standard'`) because
 *   current v3 ZIP exports omit `mp_roundtime` and map unknown end reasons to `time_ran_out`.
 */
function roundEndClockState(
  round: ReplayClockRound,
  endBoundaryTick: number,
  currentTick: number,
  safeTickrate: number,
): ReplayClockState {
  const hasNextRoundAnchor =
    round.targetEndTick != null &&
    Number.isFinite(round.targetEndTick) &&
    round.targetEndTick > endBoundaryTick;
  if (!hasNextRoundAnchor) {
    return {
      phase: 'round-end',
      label: '结束',
      secondsRemaining: 0,
      display: '结束',
      durationSource: 'observed',
    };
  }
  const secondsRemaining = Math.max(0, (round.targetEndTick! - currentTick) / safeTickrate);
  return {
    phase: 'round-end',
    label: '下一回合',
    secondsRemaining,
    display: formatClockSeconds(secondsRemaining),
    durationSource: 'observed',
  };
}

export function deriveReplayClock(
  round: ReplayClockRound,
  currentTick: number,
  tickrate: number,
  mode: ReplayClockMode = 'cursor',
): ReplayClockState {
  const safeTickrate = safeClockTickrate(tickrate);
  if (currentTick < round.freezeEndTick) {
    return {
      phase: 'freeze',
      label: '准备',
      secondsRemaining: null,
      display: '准备',
      durationSource: null,
    };
  }

  const officialEndTick =
    round.officialEndTick != null && Number.isFinite(round.officialEndTick)
      ? round.officialEndTick
      : null;
  const bombEndTick = observedBombResolutionTick(round.bomb);
  const endBoundaryTick = officialEndTick ?? bombEndTick;
  if (endBoundaryTick != null && isPastBoundary(currentTick, endBoundaryTick, mode)) {
    return roundEndClockState(round, endBoundaryTick, currentTick, safeTickrate);
  }

  if (round.bomb && currentTick >= round.bomb.plantTick) {
    if (bombEndTick != null && isPastBoundary(currentTick, bombEndTick, mode)) {
      return {
        phase: 'round-end',
        label: '结束',
        secondsRemaining: 0,
        display: '结束',
        durationSource: 'observed',
      };
    }
    const hasObservedExplosion =
      round.bomb.explodeTick != null &&
      Number.isFinite(round.bomb.explodeTick) &&
      round.bomb.explodeTick >= round.bomb.plantTick;
    const bombDuration = hasObservedExplosion
      ? (round.bomb.explodeTick! - round.bomb.plantTick) / safeTickrate
      : STANDARD_BOMB_SECONDS;
    const secondsRemaining = Math.max(
      0,
      bombDuration - (currentTick - round.bomb.plantTick) / safeTickrate,
    );
    return {
      phase: 'bomb',
      label: 'C4',
      secondsRemaining,
      display: formatClockSeconds(secondsRemaining),
      durationSource: hasObservedExplosion ? 'observed' : 'standard',
    };
  }

  const secondsRemaining = remainingRoundSeconds(
    currentTick,
    round.freezeEndTick,
    safeTickrate,
    STANDARD_ROUND_SECONDS,
  );
  return {
    phase: 'round',
    label: '回合',
    secondsRemaining,
    display: formatClockSeconds(secondsRemaining),
    durationSource: 'standard',
  };
}

const BOMB_ACTION_LABELS: Record<string, string> = {
  planted: '下包',
  defused: '拆包',
  exploded: '爆炸',
  dropped: '掉包',
  picked_up: '捡包',
  plant_begin: '开始下包',
  plant_abort: '取消下包',
  defuse_begin: '开始拆包',
  defuse_abort: '取消拆包',
};

const GRENADE_LABELS: Record<string, string> = {
  smoke: '烟雾弹',
  smokegrenade: '烟雾弹',
  flashbang: '闪光弹',
  hegrenade: '手雷',
  molotov: '燃烧弹',
  incgrenade: '燃烧弹',
  incendiary: '燃烧弹',
  decoy: '诱饵弹',
};

const END_REASON_LABELS: Record<string, string> = {
  t_win: '歼灭',
  ct_win: '歼灭',
  target_bombed: '爆炸',
  bomb_defused: '拆包',
};

export function formatTimelineEventLabel(fact: TimelineFactLabelInput): string {
  switch (fact.type) {
    case 'kill':
      return `${fact.detail.killerName ?? '环境'} 击杀 ${fact.detail.victimName}`;
    case 'bomb': {
      const actor = fact.detail.actorName ?? '未知选手';
      return `${actor} ${BOMB_ACTION_LABELS[fact.detail.action] ?? fact.detail.action}`;
    }
    case 'grenade': {
      const normalized = fact.detail.grenadeType.toLowerCase().replace(/^weapon_/, '');
      return `${fact.detail.throwerName} ${GRENADE_LABELS[normalized] ?? fact.detail.grenadeType}生效`;
    }
    case 'round-end': {
      const side = fact.detail.winnerSide === 't' ? '进攻方' : '防守方';
      const reason = END_REASON_LABELS[fact.detail.endReason];
      return reason ? `${side}获胜 · ${reason}` : `${side}获胜 · 回合结束`;
    }
  }
}

export function projectTimelineEvents(
  facts: readonly TimelineFactInput[],
  roundClocks: ReadonlyMap<number, Omit<ReplayClockRound, 'targetEndTick'>>,
  tickrate: number,
): TimelineEvent[] {
  return facts.map((fact) => {
    const label = formatTimelineEventLabel(fact);
    if (fact.type === 'round-end') {
      return {
        id: fact.id,
        roundNumber: fact.roundNumber,
        tick: fact.tick,
        timeSeconds: fact.timeSeconds,
        clockPhase: 'round-end',
        clockSeconds: 0,
        clockDurationSource: 'observed',
        clockLabel: '结束',
        type: fact.type,
        label,
        teamKey: fact.teamKey,
      };
    }

    const roundClock = roundClocks.get(fact.roundNumber);
    if (!roundClock) {
      return {
        id: fact.id,
        roundNumber: fact.roundNumber,
        tick: fact.tick,
        timeSeconds: fact.timeSeconds,
        clockPhase: 'round',
        clockSeconds: null,
        clockDurationSource: null,
        clockLabel: '—',
        type: fact.type,
        label,
        teamKey: fact.teamKey,
      };
    }

    const state = deriveReplayClock(roundClock, fact.tick, tickrate, 'event');
    const clockLabel =
      state.phase === 'round-end' ? '结束' : state.phase === 'freeze' ? '准备' : state.display;
    return {
      id: fact.id,
      roundNumber: fact.roundNumber,
      tick: fact.tick,
      timeSeconds: fact.timeSeconds,
      clockPhase: state.phase,
      clockSeconds:
        state.secondsRemaining == null ? null : roundClockSeconds(state.secondsRemaining),
      clockDurationSource: state.durationSource,
      clockLabel,
      type: fact.type,
      label,
      teamKey: fact.teamKey,
    };
  });
}

export function replayEndTick(round: WorkspaceReplayRound): number {
  const end = round.targetEndTick ?? round.officialEndTick;
  const lastDataTick = round.startTick + Math.max(0, round.frameCount - 1) * round.tickStep;
  return Math.max(round.startTick, end != null && Number.isFinite(end) ? end : lastDataTick);
}
