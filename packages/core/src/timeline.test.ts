import { timelineFactSchema, type DemoPackage } from '@cs2dak/contract';
import { describe, expect, it } from 'vitest';
import { buildTimeline, selectRoundBombLifecycle } from './timeline.js';

function createMinimalPackage(): DemoPackage {
  return {
    manifest: {
      schemaVersion: 'cs2-demo-format/3.1',
      exportedAt: '2026-12-01T00:00:00Z',
      exporter: { name: 'cs2df', version: '5.0.2' },
      parser: { name: 'cs2df', version: '5.0.2' },
      tickrate: 64,
      demo: { fileName: 'test.dem', sizeBytes: 100, hash: null },
      files: {},
    },
    match: {
      mapName: 'de_nuke',
      tickrate: 64,
      durationSeconds: 120,
      serverName: null,
      source: 'test',
      teamA: { teamKey: 'teamA', name: 'Alpha', score: 1 },
      teamB: { teamKey: 'teamB', name: 'Beta', score: 0 },
    },
    players: [
      {
        playerIndex: 0,
        steamId64: '76561198000000001',
        name: 'Alice',
        teamKey: 'teamA',
        startSide: 't',
      },
      {
        playerIndex: 1,
        steamId64: '76561198000000002',
        name: 'Bob',
        teamKey: 'teamB',
        startSide: 'ct',
      },
    ],
    rounds: [
      {
        roundNumber: 1,
        startTick: 1000,
        freezeEndTick: 1640,
        endTick: 1640 + 64 * 115,
        teamASide: 't',
        teamBSide: 'ct',
        teamAScoreBefore: 0,
        teamBScoreBefore: 0,
        teamAEconomy: 'pistol',
        teamBEconomy: 'pistol',
        winnerTeamKey: 'teamB',
        winnerSide: 'ct',
        endReason: 'time_ran_out',
      },
    ],
    kills: [
      {
        roundNumber: 1,
        tick: 1640 + 64 * 10,
        killerIndex: null,
        victimIndex: 0,
        assisterIndex: null,
        flashAssisterIndex: null,
        weapon: 'world',
        headshot: false,
        throughSmoke: false,
        noScope: false,
        attackerBlind: false,
        victimBlinded: false,
        penetratedObjects: 0,
        killerPosition: null,
        victimPosition: { x: 1, y: 2, z: 3 },
      },
    ],
    damages: [],
    playerEconomies: [],
    playerStats: [],
    blinds: [],
    bombs: [
      {
        roundNumber: 1,
        tick: 1640 + 64 * 10,
        type: 'dropped',
        site: null,
        actorIndex: null,
        position: { x: 1, y: 2, z: 3 },
      },
    ],
    grenades: [
      {
        roundNumber: 1,
        grenadeId: 'g1',
        throwerIndex: 1,
        grenade: 'incendiary',
        throwTick: 1640 + 64 * 5,
        effectTick: 1640 + 64 * 7,
        destroyTick: null,
        throwPosition: { x: 0, y: 0, z: 0 },
        effectPosition: { x: 1, y: 1, z: 1 },
      },
    ],
    clutches: [],
  } as unknown as DemoPackage;
}

describe('buildTimeline', () => {
  it('rejects a result belonging to a later round instead of publishing an impossible timeline', () => {
    const pkg = createMinimalPackage();
    const first = pkg.rounds[0]!;
    const startTick = first.endTick - 100;
    pkg.rounds.push({ ...first, roundNumber: 2, startTick, freezeEndTick: startTick + 20, endTick: startTick + 500 });
    expect(() => buildTimeline(pkg)).toThrow('rounds.result_after_next_start');
  });

  it('emits sorted structured facts without display copy or countdown assumptions', () => {
    const facts = buildTimeline(createMinimalPackage());

    expect(facts).toEqual([
      {
        id: 'grenade-0',
        roundNumber: 1,
        tick: 1640 + 64 * 7,
        timeSeconds: 7,
        type: 'grenade',
        teamKey: 'teamB',
        detail: { grenadeType: 'incendiary', throwerName: 'Bob' },
      },
      {
        id: 'bomb-0',
        roundNumber: 1,
        tick: 1640 + 64 * 10,
        timeSeconds: 10,
        type: 'bomb',
        teamKey: null,
        detail: { action: 'dropped', actorName: null, site: null },
      },
      {
        id: 'kill-0',
        roundNumber: 1,
        tick: 1640 + 64 * 10,
        timeSeconds: 10,
        type: 'kill',
        teamKey: null,
        detail: { killerName: null, victimName: 'Alice' },
      },
      {
        id: 'round-end-1',
        roundNumber: 1,
        tick: 1640 + 64 * 115,
        timeSeconds: 115,
        type: 'round-end',
        teamKey: 'teamB',
        detail: { winnerSide: 'ct', endReason: 'time_ran_out' },
      },
    ]);
    for (const fact of facts) {
      expect(timelineFactSchema.parse(fact)).toEqual(fact);
    }
    expect(/[\u4e00-\u9fff]/.test(JSON.stringify(facts))).toBe(false);
  });

  it('rejects contradictory type and detail combinations in timelineFactSchema', () => {
    const result = timelineFactSchema.safeParse({
      id: 'bad-1',
      roundNumber: 1,
      tick: 1000,
      timeSeconds: 0,
      type: 'round-end',
      teamKey: 'teamA',
      detail: { killerName: 'A', victimName: 'B' },
    });
    expect(result.success).toBe(false);
  });
});

describe('selectRoundBombLifecycle', () => {
  const pos = { x: 0, y: 0, z: 0 };

  it('selects only the earliest resolution after plant (never both defused and exploded)', () => {
    const lifecycle = selectRoundBombLifecycle([
      { roundNumber: 1, tick: 3500, type: 'exploded', site: 'a', actorIndex: null, position: pos },
      { roundNumber: 1, tick: 2000, type: 'defused', site: 'a', actorIndex: 1, position: pos },
      { roundNumber: 1, tick: 500, type: 'defused', site: 'a', actorIndex: 1, position: pos },
      { roundNumber: 1, tick: 1000, type: 'planted', site: 'a', actorIndex: 0, position: pos },
    ]);

    expect(lifecycle?.plant.tick).toBe(1000);
    expect(lifecycle?.defuseTick).toBe(2000);
    expect(lifecycle?.explodeTick).toBeNull();
  });

  it('excludes post-round plants when maxPlantTick is provided', () => {
    const lifecycle = selectRoundBombLifecycle(
      [{ roundNumber: 13, tick: 5133, type: 'planted', site: 'a', actorIndex: 0, position: pos }],
      5000,
    );
    expect(lifecycle).toBeNull();
  });
});
