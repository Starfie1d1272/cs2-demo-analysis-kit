import type { DemoPackage } from '@cs2dak/contract';
import { expect, it } from 'vitest';

import {
  aggregatePlayerRoundPerformanceFacts,
  buildPlayerRoundPerformanceFacts,
} from './performance-facts.js';

type Round = DemoPackage['rounds'][number];

const players: DemoPackage['players'] = ['A0', 'A1', 'B0', 'B1', 'B2'].map((name, index) => ({
  name,
  steamId64: String(76561198000000000n + BigInt(index)),
  teamKey: index < 2 ? 'teamA' : 'teamB',
}));

const rounds: Round[] = (
  ['ct_win', 't_win', 'target_bombed', 'time_ran_out', 'ct_win'] as const
).map((endReason, index) => {
  const teamAWon = endReason === 't_win' || endReason === 'target_bombed';
  return {
    roundNumber: index + 1,
    startTick: index * 1000 + 1,
    freezeEndTick: index * 1000 + 10,
    endTick: index * 1000 + 100,
    teamASide: 't',
    teamBSide: 'ct',
    teamAScoreBefore: [0, 0, 1, 2, 2][index]!,
    teamBScoreBefore: [0, 1, 1, 1, 2][index]!,
    teamAEconomy: 'full',
    teamBEconomy: 'full',
    winnerTeamKey: teamAWon ? 'teamA' : 'teamB',
    winnerSide: teamAWon ? 't' : 'ct',
    endReason,
  };
});

function kill(
  roundNumber: number,
  tick: number,
  killerIndex: number | null,
  victimIndex: number,
  headshot = false,
): DemoPackage['kills'][number] {
  return {
    roundNumber,
    tick: (roundNumber - 1) * 1000 + tick,
    killerIndex,
    victimIndex,
    headshot,
    assisterIndex: null,
    flashAssisterIndex: null,
    weapon: killerIndex === null ? 'c4' : 'ak47',
    killerActiveWeapon: null,
    victimActiveWeapon: null,
    flashAssist: false,
    tradeKill: false,
    tradeDeath: false,
    throughSmoke: false,
    noScope: false,
    penetratedObjects: 0,
    killerPosition: null,
    victimPosition: { x: 0, y: 0, z: 0 },
  };
}

const kills = [
  // A0 teamkills with a headshot. The next two kills share a tick; B0 dies first.
  kill(1, 20, 0, 1, true),
  kill(1, 40, 0, 2, true),
  kill(1, 40, 3, 0),
  // A0 wins and survives, then wins a round despite dying to the bomb.
  kill(2, 20, 2, 1),
  kill(2, 40, 0, 2),
  kill(2, 50, 0, 3),
  kill(2, 60, 0, 4),
  kill(3, 20, 2, 1),
  kill(3, 40, 0, 2),
  kill(3, 50, 0, 3),
  kill(3, 70, null, 0),
  // One kill at endTick counts in the clutch. The next kill and death are post-round.
  kill(4, 20, 2, 1),
  kill(4, 100, 0, 2),
  kill(4, 101, 0, 3),
  kill(4, 102, 4, 0),
  // A0 loses and dies before endTick.
  kill(5, 20, 2, 1),
  kill(5, 40, 0, 2),
  kill(5, 50, 3, 0),
];

// Offline fixture transcribed from the cs2df v5.0.1 build_clutches and
// build_player_stats rules. The expected rows are fixed independently of DAK.
// Round 3 leaves B2 alive at the bomb explosion.
const clutches: DemoPackage['clutches'] = [
  {
    roundNumber: 1,
    tick: 20,
    clutcherIndex: 0,
    opponentCount: 3,
    won: false,
    survived: false,
    killCount: 1,
  },
  {
    roundNumber: 2,
    tick: 1020,
    clutcherIndex: 0,
    opponentCount: 3,
    won: true,
    survived: true,
    killCount: 3,
  },
  {
    roundNumber: 2,
    tick: 1050,
    clutcherIndex: 4,
    opponentCount: 1,
    won: false,
    survived: false,
    killCount: 0,
  },
  {
    roundNumber: 3,
    tick: 2020,
    clutcherIndex: 0,
    opponentCount: 3,
    won: true,
    survived: false,
    killCount: 2,
  },
  {
    roundNumber: 3,
    tick: 2050,
    clutcherIndex: 4,
    opponentCount: 1,
    won: false,
    survived: true,
    killCount: 0,
  },
  {
    roundNumber: 4,
    tick: 3020,
    clutcherIndex: 0,
    opponentCount: 3,
    won: false,
    survived: true,
    killCount: 1,
  },
  {
    roundNumber: 5,
    tick: 4020,
    clutcherIndex: 0,
    opponentCount: 3,
    won: false,
    survived: false,
    killCount: 1,
  },
];

// Relevant columns of player-stats.json, in playerIndex order.
const playerStats = [
  // K  D HS FK FD Combat Bomb | 1v1 attempt/win/loss | 1v3 attempt/win/loss
  [9, 4, 1, 1, 0, 3, 1, 0, 0, 0, 5, 2, 3],
  [0, 5, 0, 0, 4, 5, 0, 0, 0, 0, 0, 0, 0],
  [4, 5, 0, 4, 1, 5, 0, 0, 0, 0, 0, 0, 0],
  [2, 3, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0],
  [1, 1, 0, 0, 0, 1, 0, 2, 0, 2, 0, 0, 0],
];

it('reconciles cs2df v5.0.1 player-stats with DAK performance facts', () => {
  const pkg: DemoPackage = {
    manifest: {
      schemaVersion: 'cs2-demo-format/3.1',
      exporter: { name: 'cs2df', version: '5.0.1' },
      parser: { name: 'fixture', version: '1' },
      demo: { hash: null, sourceFileName: null },
      mapName: 'de_mirage',
      tickrate: 64,
      exportedAt: '2026-01-01T00:00:00Z',
      files: {
        match: 'match.json',
        players: 'players.json',
        rounds: 'rounds.json',
        playerStats: 'player-stats.json',
        playerEconomies: 'player-economies.json',
        kills: 'kills.json',
        damages: 'damages.json',
        blinds: 'blinds.json',
        bombs: 'bombs.json',
        grenades: 'grenades.json',
        clutches: 'clutches.json',
      },
    },
    match: {
      mapName: 'de_mirage',
      tickrate: 64,
      durationSeconds: 65,
      serverName: null,
      source: 'fixture',
      teamA: { teamKey: 'teamA', name: null, score: 2 },
      teamB: { teamKey: 'teamB', name: null, score: 3 },
    },
    players,
    rounds,
    kills,
    clutches,
    playerEconomies: [],
    playerStats: [],
    damages: [],
    blinds: [],
    bombs: [],
    grenades: [],
  };

  const facts = buildPlayerRoundPerformanceFacts(pkg);
  const aggregates = aggregatePlayerRoundPerformanceFacts(facts);
  for (const [index, player] of players.entries()) {
    const actual = aggregates.get(player.steamId64)!;
    const one = actual.clutch.byOpponentCount['1'];
    const three = actual.clutch.byOpponentCount['3'];
    expect(
      [
        actual.kills,
        actual.deaths,
        actual.headshots,
        actual.firstKills,
        actual.firstDeaths,
        actual.combatDeaths,
        actual.bombDeaths,
        one.attempts,
        one.wins,
        one.attempts - one.wins,
        three.attempts,
        three.wins,
        three.attempts - three.wins,
      ],
      player.name,
    ).toEqual(playerStats[index]);
  }

  const clutchFacts = facts.playerRounds.flatMap(({ roundNumber, steamId64, clutch }) =>
    clutch === null ? [] : [{ roundNumber, steamId64, ...clutch }],
  );
  expect(clutchFacts).toEqual(
    clutches.map(({ clutcherIndex, ...clutch }) => ({
      steamId64: players[clutcherIndex]!.steamId64,
      ...clutch,
    })),
  );
  expect(
    facts.playerRounds.find(
      (row) => row.roundNumber === 4 && row.steamId64 === players[0]!.steamId64,
    ),
  ).toMatchObject({ kills: 2, deaths: 1, survived: false });
});
