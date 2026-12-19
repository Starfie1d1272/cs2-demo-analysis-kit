import { describe, expect, it } from 'vitest';
import {
  STANDARD_BOMB_SECONDS,
  STANDARD_ROUND_SECONDS,
  deriveReplayClock,
  formatTimelineEventLabel,
  projectTimelineEvents,
  type ReplayClockRound,
  type TimelineFactInput,
} from './replay-clock.js';

const TICKRATE = 64;

describe('deriveReplayClock', () => {
  it('returns null secondsRemaining and null durationSource during freeze', () => {
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: 1000 + 70 * TICKRATE,
      bomb: null,
    };

    expect(deriveReplayClock(round, 900, TICKRATE)).toEqual({
      phase: 'freeze',
      label: '准备',
      secondsRemaining: null,
      display: '准备',
      durationSource: null,
    });
  });

  it('always uses standard round countdown instead of short or ambiguous round durations', () => {
    // Covers both early eliminations and cs2df's overloaded `time_ran_out` fallback (e.g. 10s draw/unknown).
    const shortRound: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: 1000 + 10 * TICKRATE,
      bomb: null,
    };

    expect(deriveReplayClock(shortRound, 1000, TICKRATE)).toEqual({
      phase: 'round',
      label: '回合',
      secondsRemaining: STANDARD_ROUND_SECONDS,
      display: '1:55',
      durationSource: 'standard',
    });

    const normalRound: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: 1000 + 71 * TICKRATE,
      bomb: null,
    };
    expect(deriveReplayClock(normalRound, 1000 + 10 * TICKRATE, TICKRATE)).toEqual({
      phase: 'round',
      label: '回合',
      secondsRemaining: STANDARD_ROUND_SECONDS - 10,
      display: '1:45',
      durationSource: 'standard',
    });
  });

  it('distinguishes cursor mode (>= end) from event mode (> end) on decisive end-tick events', () => {
    const endTick = 1000 + 71 * TICKRATE;
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: endTick,
      targetEndTick: endTick + 5 * TICKRATE,
      bomb: null,
    };

    expect(deriveReplayClock(round, endTick, TICKRATE, 'cursor')).toEqual({
      phase: 'round-end',
      label: '下一回合',
      secondsRemaining: 5,
      display: '0:05',
      durationSource: 'observed',
    });

    expect(deriveReplayClock(round, endTick, TICKRATE, 'event')).toEqual({
      phase: 'round',
      label: '回合',
      secondsRemaining: STANDARD_ROUND_SECONDS - 71,
      display: '0:44',
      durationSource: 'standard',
    });
  });

  it('uses observed bomb fuse duration when explodeTick is valid', () => {
    const plantTick = 1000 + 60 * TICKRATE;
    const explodeTick = plantTick + 41 * TICKRATE;
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: explodeTick,
      bomb: { plantTick, defuseTick: null, explodeTick },
    };

    expect(deriveReplayClock(round, plantTick + 10 * TICKRATE, TICKRATE)).toEqual({
      phase: 'bomb',
      label: 'C4',
      secondsRemaining: 31,
      display: '0:31',
      durationSource: 'observed',
    });
  });

  it('uses standard bomb countdown for defused bombs instead of defuse duration', () => {
    const plantTick = 1000 + 60 * TICKRATE;
    const defuseTick = plantTick + 18 * TICKRATE;
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: defuseTick,
      bomb: { plantTick, defuseTick, explodeTick: null },
    };

    expect(deriveReplayClock(round, plantTick + 10 * TICKRATE, TICKRATE)).toEqual({
      phase: 'bomb',
      label: 'C4',
      secondsRemaining: STANDARD_BOMB_SECONDS - 10,
      display: '0:30',
      durationSource: 'standard',
    });
  });

  it('ends active bomb phase on defuseTick even when officialEndTick is later or missing', () => {
    const plantTick = 1000 + 60 * TICKRATE;
    const defuseTick = plantTick + 10 * TICKRATE;
    const legacyRound: ReplayClockRound = {
      freezeEndTick: 1000,
      bomb: { plantTick, defuseTick, explodeTick: null },
    };
    expect(deriveReplayClock(legacyRound, defuseTick + TICKRATE, TICKRATE, 'cursor')).toEqual({
      phase: 'round-end',
      label: '结束',
      secondsRemaining: 0,
      display: '结束',
      durationSource: 'observed',
    });
    expect(deriveReplayClock(legacyRound, defuseTick, TICKRATE, 'event')).toMatchObject({
      phase: 'bomb',
      secondsRemaining: STANDARD_BOMB_SECONDS - 10,
      durationSource: 'standard',
    });

    const earlyDefuseRound: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: 7000,
      bomb: { plantTick: 4000, defuseTick: 4640, explodeTick: null },
    };
    expect(deriveReplayClock(earlyDefuseRound, 4641, TICKRATE, 'cursor')).toEqual({
      phase: 'round-end',
      label: '结束',
      secondsRemaining: 0,
      display: '结束',
      durationSource: 'observed',
    });
    expect(deriveReplayClock(earlyDefuseRound, 4640, TICKRATE, 'event')).toMatchObject({
      phase: 'bomb',
      secondsRemaining: STANDARD_BOMB_SECONDS - 10,
      durationSource: 'standard',
    });
  });

  it('shows neutral 结束 instead of 下一回合 0:00 when no next-round anchor exists', () => {
    const endTick = 1000 + 71 * TICKRATE;
    const lastRound: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: endTick,
      bomb: null,
    };

    expect(deriveReplayClock(lastRound, endTick, TICKRATE, 'cursor')).toEqual({
      phase: 'round-end',
      label: '结束',
      secondsRemaining: 0,
      display: '结束',
      durationSource: 'observed',
    });
  });

  it('prioritizes standard bomb countdown when explodeTick is earlier than plantTick', () => {
    const plantTick = 1000 + 60 * TICKRATE;
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: plantTick + 45 * TICKRATE,
      bomb: { plantTick, defuseTick: null, explodeTick: plantTick - 10 },
    };

    const state = deriveReplayClock(round, plantTick + 5 * TICKRATE, TICKRATE);
    expect(state.phase).toBe('bomb');
    expect(state.secondsRemaining).toBe(STANDARD_BOMB_SECONDS - 5);
    expect(state.durationSource).toBe('standard');
  });

  it('classifies post-round ticks (including post-round plants) as round-end', () => {
    const officialEndTick = 1000 + 43 * TICKRATE;
    const targetEndTick = officialEndTick + 7 * TICKRATE;
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick,
      targetEndTick,
      bomb: {
        plantTick: officialEndTick + 2 * TICKRATE,
        defuseTick: null,
        explodeTick: null,
      },
    };

    expect(deriveReplayClock(round, officialEndTick + 2 * TICKRATE, TICKRATE)).toEqual({
      phase: 'round-end',
      label: '下一回合',
      secondsRemaining: 5,
      display: '0:05',
      durationSource: 'observed',
    });
    expect(deriveReplayClock(round, officialEndTick + 2 * TICKRATE, TICKRATE, 'event')).toEqual({
      phase: 'round-end',
      label: '下一回合',
      secondsRemaining: 5,
      display: '0:05',
      durationSource: 'observed',
    });
  });

  it('defaults non-positive or non-finite tickrate to 64', () => {
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: 1000 + 115 * 64,
      bomb: null,
    };

    expect(deriveReplayClock(round, 1000 + 15 * 64, 0).secondsRemaining).toBe(100);
    expect(deriveReplayClock(round, 1000 + 15 * 64, Number.NaN).secondsRemaining).toBe(100);
  });
});

describe('formatTimelineEventLabel & projectTimelineEvents', () => {
  it('formats structured timeline details into display labels aligned with event ticks', () => {
    expect(formatTimelineEventLabel({ type: 'kill', detail: { killerName: null, victimName: 'V' } })).toBe(
      '环境 击杀 V',
    );
    expect(
      formatTimelineEventLabel({
        type: 'bomb',
        detail: { action: 'plant_abort', actorName: null, site: 'a' },
      }),
    ).toBe('未知选手 取消下包');
    expect(
      formatTimelineEventLabel({
        type: 'grenade',
        detail: { grenadeType: 'weapon_incendiary', throwerName: 'P' },
      }),
    ).toBe('P 燃烧弹生效');
    expect(
      formatTimelineEventLabel({
        type: 'round-end',
        detail: { winnerSide: 'ct', endReason: 'time_ran_out' },
      }),
    ).toBe('防守方获胜 · 回合结束');
    expect(
      formatTimelineEventLabel({
        type: 'round-end',
        detail: { winnerSide: 't', endReason: 'target_bombed' },
      }),
    ).toBe('进攻方获胜 · 爆炸');
  });

  it('projects facts using event mode so decisive end-tick kills keep their clock', () => {
    const freezeEndTick = 1000;
    const plantTick = freezeEndTick + 60 * TICKRATE;
    const explodeTick = plantTick + 41 * TICKRATE;
    const r2End = 10000 + 71 * TICKRATE;
    const clocks = new Map([
      [
        1,
        {
          freezeEndTick,
          officialEndTick: explodeTick,
          bomb: { plantTick, defuseTick: null, explodeTick },
        },
      ],
      [
        2,
        {
          freezeEndTick: 10000,
          officialEndTick: r2End,
          bomb: { plantTick: r2End + 133, defuseTick: null, explodeTick: null },
        },
      ],
    ]);

    const facts: TimelineFactInput[] = [
      {
        id: 'freeze-grenade',
        roundNumber: 1,
        tick: 900,
        timeSeconds: 0,
        type: 'grenade',
        teamKey: 'teamA',
        detail: { grenadeType: 'smoke', throwerName: 'A' },
      },
      {
        id: 'bomb-kill',
        roundNumber: 1,
        tick: plantTick + 10 * TICKRATE,
        timeSeconds: 70,
        type: 'kill',
        teamKey: 'teamB',
        detail: { killerName: 'B', victimName: 'A' },
      },
      {
        id: 'exploded-at-end',
        roundNumber: 1,
        tick: explodeTick,
        timeSeconds: 101,
        type: 'bomb',
        teamKey: 'teamA',
        detail: { action: 'exploded', actorName: null, site: 'a' },
      },
      {
        id: 'decisive-final-kill',
        roundNumber: 2,
        tick: r2End,
        timeSeconds: 71,
        type: 'kill',
        teamKey: 'teamA',
        detail: { killerName: 'A', victimName: 'B' },
      },
      {
        id: 'post-round-plant',
        roundNumber: 2,
        tick: r2End + 133,
        timeSeconds: 73.08,
        type: 'bomb',
        teamKey: 'teamA',
        detail: { action: 'planted', actorName: 'A', site: 'a' },
      },
      {
        id: 'round-end-marker',
        roundNumber: 2,
        tick: r2End,
        timeSeconds: 71,
        type: 'round-end',
        teamKey: 'teamA',
        detail: { winnerSide: 't', endReason: 't_win' },
      },
      {
        id: 'orphan-event',
        roundNumber: 99,
        tick: 50000,
        timeSeconds: 0,
        type: 'kill',
        teamKey: null,
        detail: { killerName: null, victimName: 'Z' },
      },
    ];

    const projected = projectTimelineEvents(facts, clocks, TICKRATE);
    expect(projected[0]).toMatchObject({
      clockPhase: 'freeze',
      clockSeconds: null,
      clockDurationSource: null,
      clockLabel: '准备',
      label: 'A 烟雾弹生效',
    });
    expect(projected[1]).toMatchObject({
      clockPhase: 'bomb',
      clockSeconds: 31,
      clockDurationSource: 'observed',
      clockLabel: '0:31',
      label: 'B 击杀 A',
    });
    expect(projected[2]).toMatchObject({
      clockPhase: 'bomb',
      clockSeconds: 0,
      clockDurationSource: 'observed',
      clockLabel: '0:00',
      label: '未知选手 爆炸',
    });
    expect(projected[3]).toMatchObject({
      clockPhase: 'round',
      clockSeconds: 44,
      clockDurationSource: 'standard',
      clockLabel: '0:44',
    });
    expect(projected[4]).toMatchObject({
      clockPhase: 'round-end',
      clockSeconds: 0,
      clockDurationSource: 'observed',
      clockLabel: '结束',
    });
    expect(projected[5]).toMatchObject({
      clockPhase: 'round-end',
      clockSeconds: 0,
      clockDurationSource: 'observed',
      clockLabel: '结束',
    });
    expect(projected[6]).toMatchObject({
      clockPhase: 'round',
      clockSeconds: null,
      clockDurationSource: null,
      clockLabel: '—',
    });
  });
});
