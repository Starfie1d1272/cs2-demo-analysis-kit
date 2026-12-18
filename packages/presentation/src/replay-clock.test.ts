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
      endReason: 'ct_win',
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

  it('uses observed round duration when endReason is time_ran_out', () => {
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: 1000 + 90 * TICKRATE,
      endReason: 'time_ran_out',
      bomb: null,
    };

    const state = deriveReplayClock(round, 1000 + 15 * TICKRATE, TICKRATE);
    expect(state).toEqual({
      phase: 'round',
      label: '回合',
      secondsRemaining: 75,
      display: '1:15',
      durationSource: 'observed',
    });
  });

  it('uses standard approximation instead of early-elimination actual duration', () => {
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: 1000 + 20 * TICKRATE,
      endReason: 'ct_win',
      bomb: null,
    };

    const state = deriveReplayClock(round, 1000 + 10 * TICKRATE, TICKRATE);
    expect(state).toEqual({
      phase: 'round',
      label: '回合',
      secondsRemaining: STANDARD_ROUND_SECONDS - 10,
      display: '1:45',
      durationSource: 'standard',
    });
  });

  it('falls back to standard round countdown when endReason or officialEndTick is missing', () => {
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      bomb: null,
    };

    const state = deriveReplayClock(round, 1000 + 5 * TICKRATE, TICKRATE);
    expect(state.phase).toBe('round');
    expect(state.secondsRemaining).toBe(STANDARD_ROUND_SECONDS - 5);
    expect(state.durationSource).toBe('standard');
  });

  it('uses observed bomb fuse duration when explodeTick is valid', () => {
    const plantTick = 1000 + 60 * TICKRATE;
    const explodeTick = plantTick + 41 * TICKRATE;
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: explodeTick,
      endReason: 'target_bombed',
      bomb: { plantTick, defuseTick: null, explodeTick },
    };

    const state = deriveReplayClock(round, plantTick + 10 * TICKRATE, TICKRATE);
    expect(state).toEqual({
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
      endReason: 'bomb_defused',
      bomb: { plantTick, defuseTick, explodeTick: null },
    };

    const state = deriveReplayClock(round, plantTick + 10 * TICKRATE, TICKRATE);
    expect(state).toEqual({
      phase: 'bomb',
      label: 'C4',
      secondsRemaining: STANDARD_BOMB_SECONDS - 10,
      display: '0:30',
      durationSource: 'standard',
    });
  });

  it('prioritizes standard bomb countdown when explodeTick is earlier than plantTick', () => {
    const plantTick = 1000 + 60 * TICKRATE;
    const round: ReplayClockRound = {
      freezeEndTick: 1000,
      officialEndTick: plantTick + 45 * TICKRATE,
      endReason: 'target_bombed',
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
      endReason: 't_win',
      bomb: {
        plantTick: officialEndTick + 2 * TICKRATE,
        defuseTick: null,
        explodeTick: null,
      },
    };

    const state = deriveReplayClock(round, officialEndTick + 2 * TICKRATE, TICKRATE);
    expect(state).toEqual({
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
      endReason: 'time_ran_out',
      bomb: null,
    };

    expect(deriveReplayClock(round, 1000 + 15 * 64, 0).secondsRemaining).toBe(100);
    expect(deriveReplayClock(round, 1000 + 15 * 64, Number.NaN).secondsRemaining).toBe(100);
  });
});

describe('formatTimelineEventLabel & projectTimelineEvents', () => {
  it('formats structured timeline details into display labels', () => {
    expect(formatTimelineEventLabel({ kind: 'kill', killerName: null, victimName: 'V' })).toBe(
      '环境 击杀 V',
    );
    expect(
      formatTimelineEventLabel({
        kind: 'bomb',
        action: 'plant_abort',
        actorName: null,
        site: 'a',
      }),
    ).toBe('未知选手 取消下包');
    expect(
      formatTimelineEventLabel({
        kind: 'grenade',
        grenadeType: 'weapon_incendiary',
        throwerName: 'P',
      }),
    ).toBe('P 投掷燃烧弹');
    expect(
      formatTimelineEventLabel({
        kind: 'round-end',
        winnerSide: 'ct',
        endReason: 'time_ran_out',
      }),
    ).toBe('防守方获胜 · 时间耗尽');
  });

  it('projects facts using the same clock semantics as deriveReplayClock', () => {
    const freezeEndTick = 1000;
    const plantTick = freezeEndTick + 60 * TICKRATE;
    const explodeTick = plantTick + 41 * TICKRATE;
    const clocks = new Map([
      [
        1,
        {
          freezeEndTick,
          officialEndTick: explodeTick,
          endReason: 'target_bombed',
          bomb: { plantTick, defuseTick: null, explodeTick },
        },
      ],
      [
        2,
        {
          freezeEndTick: 10000,
          officialEndTick: 10000 + 25 * TICKRATE,
          endReason: 't_win',
          bomb: null,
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
        detail: { kind: 'grenade', grenadeType: 'smoke', throwerName: 'A' },
      },
      {
        id: 'bomb-kill',
        roundNumber: 1,
        tick: plantTick + 10 * TICKRATE,
        timeSeconds: 70,
        type: 'kill',
        teamKey: 'teamB',
        detail: { kind: 'kill', killerName: 'B', victimName: 'A' },
      },
      {
        id: 'exploded-at-end',
        roundNumber: 1,
        tick: explodeTick,
        timeSeconds: 101,
        type: 'bomb',
        teamKey: 'teamA',
        detail: { kind: 'bomb', action: 'exploded', actorName: null, site: 'a' },
      },
      {
        id: 'early-elim-kill',
        roundNumber: 2,
        tick: 10000 + 10 * TICKRATE,
        timeSeconds: 10,
        type: 'kill',
        teamKey: 'teamA',
        detail: { kind: 'kill', killerName: 'A', victimName: 'B' },
      },
      {
        id: 'orphan-event',
        roundNumber: 99,
        tick: 50000,
        timeSeconds: 0,
        type: 'kill',
        teamKey: null,
        detail: { kind: 'kill', killerName: null, victimName: 'Z' },
      },
    ];

    const projected = projectTimelineEvents(facts, clocks, TICKRATE);
    expect(projected[0]).toMatchObject({
      clockPhase: 'freeze',
      clockSeconds: null,
      clockDurationSource: null,
      clockLabel: '准备',
      label: 'A 投掷烟雾弹',
    });
    expect(projected[1]).toMatchObject({
      clockPhase: 'bomb',
      clockSeconds: 31,
      clockDurationSource: 'observed',
      clockLabel: '0:31',
      label: 'B 击杀 A',
    });
    expect(projected[2]).toMatchObject({
      clockPhase: 'round-end',
      clockSeconds: 0,
      clockDurationSource: 'observed',
      clockLabel: '结束',
      label: '未知选手 爆炸',
    });
    expect(projected[3]).toMatchObject({
      clockPhase: 'round',
      clockSeconds: 105,
      clockDurationSource: 'standard',
      clockLabel: '1:45',
    });
    expect(projected[4]).toMatchObject({
      clockPhase: 'round',
      clockSeconds: null,
      clockDurationSource: null,
      clockLabel: '—',
    });
  });
});
