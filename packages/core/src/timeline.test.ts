import type { DemoPackage } from '@cs2dak/contract';
import { describe, expect, it } from 'vitest';
import { buildTimeline } from './timeline.js';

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
        detail: { kind: 'grenade', grenadeType: 'incendiary', throwerName: 'Bob' },
      },
      {
        id: 'bomb-0',
        roundNumber: 1,
        tick: 1640 + 64 * 10,
        timeSeconds: 10,
        type: 'bomb',
        teamKey: null,
        detail: { kind: 'bomb', action: 'dropped', actorName: null, site: null },
      },
      {
        id: 'kill-0',
        roundNumber: 1,
        tick: 1640 + 64 * 10,
        timeSeconds: 10,
        type: 'kill',
        teamKey: null,
        detail: { kind: 'kill', killerName: null, victimName: 'Alice' },
      },
      {
        id: 'round-end-1',
        roundNumber: 1,
        tick: 1640 + 64 * 115,
        timeSeconds: 115,
        type: 'round-end',
        teamKey: 'teamB',
        detail: { kind: 'round-end', winnerSide: 'ct', endReason: 'time_ran_out' },
      },
    ]);
    expect(/[\u4e00-\u9fff]/.test(JSON.stringify(facts))).toBe(false);
  });
});
