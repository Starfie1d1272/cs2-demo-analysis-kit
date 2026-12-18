import type { Side, TeamKey } from './models/primitives.js';
import type { ReplayClockDurationSource, TimelineEvent } from './models/summary.js';
import type { WorkspaceReplayRound } from './models/workspace.js';

export type ReplayClockPhase = 'freeze' | 'round' | 'bomb' | 'round-end';
export type { ReplayClockDurationSource };

export interface ReplayClockRound {
  freezeEndTick: number;
  officialEndTick?: number;
  targetEndTick?: number;
  endReason?: string;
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

export type TimelineFactDetailInput =
  | {
      kind: 'kill';
      killerName: string | null;
      victimName: string;
    }
  | {
      kind: 'bomb';
      action: string;
      actorName: string | null;
      site: 'a' | 'b' | null;
    }
  | {
      kind: 'grenade';
      grenadeType: string;
      throwerName: string;
    }
  | {
      kind: 'round-end';
      winnerSide: Side;
      endReason: string;
    };

export interface TimelineFactInput {
  id: string;
  roundNumber: number;
  tick: number;
  timeSeconds: number;
  type: TimelineEvent['type'];
  teamKey: TeamKey | null;
  detail: TimelineFactDetailInput;
}

export const STANDARD_ROUND_SECONDS = 115;
export const STANDARD_BOMB_SECONDS = 40;

function safeClockTickrate(tickrate: number): number {
  return Number.isFinite(tickrate) && tickrate > 0 ? tickrate : 64;
}

function roundClockSeconds(seconds: number): number {
  return Math.round(seconds * 100) / 100;
}

export function formatClockSeconds(seconds: number): string {
  const safe = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

/**
 * Derive match clock state for a tick using observed round/bomb events first:
 * - Freeze phase: no countdown (`secondsRemaining: null`, `durationSource: null`).
 * - Post-round (`currentTick >= officialEndTick`): observed transition window toward `targetEndTick`.
 * - Bomb phase (`currentTick >= plantTick`): observed `explodeTick - plantTick` when available;
 *   otherwise explicit standard C4 approximation (`STANDARD_BOMB_SECONDS`, `durationSource: 'standard'`).
 *   Early defusal / elimination ticks are never treated as total fuse duration.
 * - Active round phase: observed `officialEndTick - freezeEndTick` only when `endReason === 'time_ran_out'`;
 *   otherwise explicit standard round approximation (`STANDARD_ROUND_SECONDS`, `durationSource: 'standard'`).
 *   Early elimination durations are never confused with the round countdown timer.
 */
export function deriveReplayClock(
  round: ReplayClockRound,
  currentTick: number,
  tickrate: number,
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

  if (
    round.officialEndTick != null &&
    Number.isFinite(round.officialEndTick) &&
    currentTick >= round.officialEndTick
  ) {
    const endTick =
      round.targetEndTick != null && Number.isFinite(round.targetEndTick)
        ? round.targetEndTick
        : round.officialEndTick;
    const secondsRemaining = Math.max(0, (endTick - currentTick) / safeTickrate);
    return {
      phase: 'round-end',
      label: '下一回合',
      secondsRemaining,
      display: formatClockSeconds(secondsRemaining),
      durationSource: 'observed',
    };
  }

  if (round.bomb && currentTick >= round.bomb.plantTick) {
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

  const hasObservedRoundTimeout =
    round.endReason === 'time_ran_out' &&
    round.officialEndTick != null &&
    Number.isFinite(round.officialEndTick) &&
    round.officialEndTick >= round.freezeEndTick;
  const roundDuration = hasObservedRoundTimeout
    ? (round.officialEndTick! - round.freezeEndTick) / safeTickrate
    : STANDARD_ROUND_SECONDS;
  const secondsRemaining = Math.max(
    0,
    roundDuration - (currentTick - round.freezeEndTick) / safeTickrate,
  );
  return {
    phase: 'round',
    label: '回合',
    secondsRemaining,
    display: formatClockSeconds(secondsRemaining),
    durationSource: hasObservedRoundTimeout ? 'observed' : 'standard',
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
  time_ran_out: '时间耗尽',
};

export function formatTimelineEventLabel(detail: TimelineFactDetailInput): string {
  switch (detail.kind) {
    case 'kill':
      return `${detail.killerName ?? '环境'} 击杀 ${detail.victimName}`;
    case 'bomb': {
      const actor = detail.actorName ?? '未知选手';
      return `${actor} ${BOMB_ACTION_LABELS[detail.action] ?? detail.action}`;
    }
    case 'grenade': {
      const normalized = detail.grenadeType.toLowerCase().replace(/^weapon_/, '');
      return `${detail.throwerName} 投掷${GRENADE_LABELS[normalized] ?? detail.grenadeType}`;
    }
    case 'round-end': {
      const side = detail.winnerSide === 't' ? '进攻方' : '防守方';
      return `${side}获胜 · ${END_REASON_LABELS[detail.endReason] ?? detail.endReason}`;
    }
  }
}

export function projectTimelineEvents(
  facts: readonly TimelineFactInput[],
  roundClocks: ReadonlyMap<number, Omit<ReplayClockRound, 'targetEndTick'>>,
  tickrate: number,
): TimelineEvent[] {
  return facts.map((fact) => {
    const label = formatTimelineEventLabel(fact.detail);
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

    const state = deriveReplayClock(roundClock, fact.tick, tickrate);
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
