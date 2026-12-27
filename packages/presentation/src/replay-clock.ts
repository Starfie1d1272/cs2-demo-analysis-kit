import { STANDARD_BOMB_SECONDS, STANDARD_ROUND_SECONDS, formatClockSeconds } from '@cs2dak/maps';
import type { Side, TeamKey } from './models/primitives.js';
import type { ReplayClockDurationSource, TimelineEvent } from './models/summary.js';
import {
  deriveReplayClock as sampleClock,
  type ReplayClockMode,
  type ReplayClockPhase,
  type ReplayClockRound,
} from '@cs2-toolkit/replay';

export { replayEndTick } from '@cs2-toolkit/replay';
export type { ReplayClockMode, ReplayClockPhase, ReplayClockRound, ReplayClockDurationSource };

export { STANDARD_BOMB_SECONDS, STANDARD_ROUND_SECONDS, formatClockSeconds };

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

function roundClockSeconds(seconds: number): number {
  return Math.round(seconds * 100) / 100;
}

/** Toolkit owns tick boundaries and durations. Presentation owns the localized clock. */
export function deriveReplayClock(
  round: ReplayClockRound,
  currentTick: number,
  tickrate: number,
  mode: ReplayClockMode = 'cursor',
): ReplayClockState {
  const { phase, secondsRemaining, durationSource, nextRound } = sampleClock(
    round,
    currentTick,
    tickrate,
    { roundSeconds: STANDARD_ROUND_SECONDS, bombSeconds: STANDARD_BOMB_SECONDS },
    mode,
  );
  const label = {
    freeze: '准备',
    round: '回合',
    bomb: 'C4',
    'round-end': nextRound ? '下一回合' : '结束',
  }[phase];
  const display =
    secondsRemaining == null || (phase === 'round-end' && !nextRound)
      ? label
      : formatClockSeconds(secondsRemaining);
  return { phase, label, secondsRemaining, display, durationSource };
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
