import { buildSeasonCohortFromRows, type SeasonCohortFactRow } from '@cs2dak/cohort';
import { round } from './season-metrics.js';
import { buildRatingSpatialContext, deriveRRIndicators, deriveRRSignals } from './rating-inputs.js';
import { displayWeaponName } from '@cs2dak/presentation';
import type { DemoPackage } from '@cs2dak/contract';
import type { TeamMapRoleMatrix } from '@cs2dak/tactics';

import {
  aggregatePlayerRoundPerformanceFacts,
  buildPlayerRoundPerformanceFacts,
  assertTrustedRoundResults,
  type PlayerRoundPerformanceFacts,
} from '@cs2dak/core';

import type {
  TeamComparisonPlayerRow,
  TeamComparisonSideMatch,
  TeamComparisonSide,
  TeamComparisonModel,
  TeamOverviewModel,
} from '@cs2dak/presentation';

export interface TeamComparisonInput {
  matchId: string;
  pkg: DemoPackage;
  performanceFacts?: PlayerRoundPerformanceFacts;
}

export interface TeamComparisonFacts {
  matchId: string;
  mapName: string;
  teams: Record<'teamA' | 'teamB', string>;
  teamEntityKeys?: Record<'teamA' | 'teamB', string>;
  players: Array<{ steamId64: string; name: string; teamKey: 'teamA' | 'teamB' }>;
  playerStats: Array<{
    playerSteamId64: string;
    rounds: number;
    kills: number;
    deaths: number;
    damageHealth: number;
    kastRounds: number;
  }>;
  /** Core-owned weapon aggregates; raw kills remain available as event facts. */
  playerWeapons?: Array<{
    playerSteamId64: string;
    weapon: string;
    kills: number;
    headshotKills: number;
  }>;
  kills: Array<{
    killerSteamId64: string | null;
    roundNumber: number;
    tick: number;
    weapon: string;
  }>;
  rounds: Array<{ teamAEconomy: string; teamBEconomy: string; winnerTeamKey: 'teamA' | 'teamB' }>;
}

function teamName(pkg: DemoPackage, key: string): string {
  return key === 'teamA' ? (pkg.match.teamA.name ?? 'Team A') : (pkg.match.teamB.name ?? 'Team B');
}

function averageNullable(values: Array<number | null | undefined>): number | null {
  const nums = values.filter((value): value is number => value != null && Number.isFinite(value));
  return nums.length > 0
    ? round(nums.reduce((sum, value) => sum + value, 0) / nums.length, 2)
    : null;
}

export function extractTeamComparisonFacts(input: TeamComparisonInput): TeamComparisonFacts {
  const { pkg } = input;
  assertTrustedRoundResults(pkg);
  const performanceFacts = input.performanceFacts ?? buildPlayerRoundPerformanceFacts(pkg);
  const performanceBySteamId = aggregatePlayerRoundPerformanceFacts(performanceFacts);
  return {
    matchId: input.matchId,
    mapName: pkg.match.mapName,
    teams: {
      teamA: teamName(pkg, 'teamA'),
      teamB: teamName(pkg, 'teamB'),
    },
    players: pkg.players.map((player) => ({
      steamId64: player.steamId64,
      name: player.name,
      teamKey: player.teamKey,
    })),
    playerStats: pkg.players.flatMap((player) => {
      const summary = performanceBySteamId.get(player.steamId64);
      return summary
        ? [
            {
              playerSteamId64: player.steamId64,
              rounds: summary.rounds,
              kills: summary.kills,
              deaths: summary.deaths,
              damageHealth: summary.damage,
              kastRounds: summary.kastRounds,
            },
          ]
        : [];
    }),
    playerWeapons: pkg.players.flatMap((player) => {
      const summary = performanceBySteamId.get(player.steamId64);
      return (
        summary?.weapons.map((weapon) => ({
          playerSteamId64: player.steamId64,
          weapon: weapon.weapon,
          kills: weapon.kills,
          headshotKills: weapon.headshotKills,
        })) ?? []
      );
    }),
    kills: pkg.kills.map((kill) => ({
      killerSteamId64:
        kill.killerIndex != null ? (pkg.players[kill.killerIndex]?.steamId64 ?? null) : null,
      roundNumber: kill.roundNumber,
      tick: kill.tick,
      weapon: kill.weapon,
    })),
    rounds: pkg.rounds.map((roundRow) => ({
      teamAEconomy: roundRow.teamAEconomy,
      teamBEconomy: roundRow.teamBEconomy,
      winnerTeamKey: roundRow.winnerTeamKey,
    })),
  };
}

/**
 * @param inputs  cohort 内全部比赛的 facts
 * @param requestedPair  指定要对比的两队名（如 UI 选了 A/B）；缺省取场次最多的两队。
 *                       两队**无需互相交手**——各自跨全部己方比赛聚合，服务赛前侦察。
 */
export function buildTeamComparisonFromFacts(
  inputs: TeamComparisonFacts[],
  requestedPair?: [string, string],
  ratingRows: SeasonCohortFactRow[] = [],
): TeamComparisonModel {
  const matchCounts = new Map<string, number>();
  const labels = new Map<string, string>();
  const keyFor = (input: TeamComparisonFacts, slot: 'teamA' | 'teamB') =>
    input.teamEntityKeys?.[slot] ?? input.teams[slot];
  for (const input of inputs) {
    for (const slot of ['teamA', 'teamB'] as const)
      labels.set(keyFor(input, slot), input.teams[slot]);
    for (const key of new Set([keyFor(input, 'teamA'), keyFor(input, 'teamB')])) {
      matchCounts.set(key, (matchCounts.get(key) ?? 0) + 1);
    }
  }
  const availableTeams = [...matchCounts.entries()]
    .map(([key, matches]) => ({ key, name: labels.get(key)!, matches }))
    .sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name));

  const empty = (): TeamComparisonModel => ({
    version: 'cs2-demo-analysis-kit/team-comparison-0.2',
    teams: [],
    radar: [],
    availableTeams,
  });

  const valid = (name: string | undefined): name is string => name != null && matchCounts.has(name);
  const teamNames = requestedPair
    ? valid(requestedPair[0]) && valid(requestedPair[1]) && requestedPair[0] !== requestedPair[1]
      ? [requestedPair[0], requestedPair[1]]
      : []
    : availableTeams.slice(0, 2).map((team) => team.key);
  if (teamNames.length < 2) return empty();

  const sides = teamNames.map((name): TeamComparisonSide => {
    const playerRows = new Map<
      string,
      TeamComparisonPlayerRow & {
        rounds: number;
        kills: number;
        deaths: number;
        damage: number;
        kastRounds: number;
      }
    >();
    const weaponKills = new Map<string, number>();
    const economy = new Map<string, { rounds: number; wins: number }>();
    const matches: TeamComparisonSideMatch[] = [];
    for (const input of inputs) {
      const playerBySteam = new Map(input.players.map((player) => [player.steamId64, player]));
      for (const [teamKey, candidate] of [
        ['teamA', keyFor(input, 'teamA')],
        ['teamB', keyFor(input, 'teamB')],
      ] as const) {
        if (candidate !== name) continue;
        let roundsWon = 0;
        let roundsLost = 0;
        for (const round of input.rounds) {
          if (round.winnerTeamKey === teamKey) roundsWon += 1;
          else roundsLost += 1;
        }
        matches.push({
          matchId: input.matchId,
          mapName: input.mapName,
          opponent: teamKey === 'teamA' ? input.teams.teamB : input.teams.teamA,
          roundsWon,
          roundsLost,
          won: roundsWon > roundsLost,
        });
        for (const stat of input.playerStats) {
          const player = playerBySteam.get(stat.playerSteamId64);
          if (!player || player.teamKey !== teamKey) continue;
          const current = playerRows.get(player.steamId64) ?? {
            teamName: labels.get(name) ?? name,
            steamId64: player.steamId64,
            name: player.name,
            rr: null,
            adr: null,
            kast: null,
            kpr: null,
            dpr: null,
            rounds: 0,
            kills: 0,
            deaths: 0,
            damage: 0,
            kastRounds: 0,
          };
          current.rounds += stat.rounds;
          current.kills += stat.kills;
          current.deaths += stat.deaths;
          current.damage += stat.damageHealth;
          current.kastRounds += stat.kastRounds;
          playerRows.set(player.steamId64, current);
        }
        for (const weapon of input.playerWeapons ?? []) {
          const killer = playerBySteam.get(weapon.playerSteamId64);
          if (!killer || killer.teamKey !== teamKey) continue;
          const label = killWeaponLabel(weapon.weapon);
          weaponKills.set(label, (weaponKills.get(label) ?? 0) + weapon.kills);
        }
        for (const round of input.rounds) {
          const type = teamKey === 'teamA' ? round.teamAEconomy : round.teamBEconomy;
          const cell = economy.get(type) ?? { rounds: 0, wins: 0 };
          cell.rounds += 1;
          if (round.winnerTeamKey === teamKey) cell.wins += 1;
          economy.set(type, cell);
        }
      }
    }
    const scopedRatings = ratingRows.filter((row) =>
      inputs.some(
        (input) =>
          input.matchId === row.matchId &&
          keyFor(input, row.teamKey) === name &&
          input.players.some(
            (player) => player.steamId64 === row.steamId64 && player.teamKey === row.teamKey,
          ) &&
          input.playerStats.some((stat) => stat.playerSteamId64 === row.steamId64),
      ),
    );
    const ratings = new Map(
      buildSeasonCohortFromRows(scopedRatings).players.map((player) => [
        player.primarySteamId64,
        player.accountRR,
      ]),
    );
    const players = [...playerRows.values()]
      .map((row) => ({
        teamName: row.teamName,
        steamId64: row.steamId64,
        name: row.name,
        rr:
          scopedRatings.filter((r) => r.steamId64 === row.steamId64).length ===
          inputs.filter(
            (input) =>
              input.players.some(
                (p) => p.steamId64 === row.steamId64 && keyFor(input, p.teamKey) === name,
              ) && input.playerStats.some((p) => p.playerSteamId64 === row.steamId64),
          ).length
            ? (ratings.get(row.steamId64) ?? null)
            : null,
        adr: row.rounds > 0 ? round(row.damage / row.rounds, 1) : null,
        kast: row.rounds > 0 ? round((row.kastRounds / row.rounds) * 100, 1) : null,
        kpr: row.rounds > 0 ? round(row.kills / row.rounds, 3) : null,
        dpr: row.rounds > 0 ? round(row.deaths / row.rounds, 3) : null,
      }))
      .sort((a, b) => (b.rr ?? -Infinity) - (a.rr ?? -Infinity));
    const totalWeaponKills = [...weaponKills.values()].reduce((sum, value) => sum + value, 0);
    return {
      teamKey: name,
      teamName: labels.get(name) ?? name,
      matchCount: new Set(matches.map((match) => match.matchId)).size,
      players,
      weaponPreference: [...weaponKills.entries()]
        .map(([weapon, kills]) => ({
          weapon,
          label: displayWeaponName(weapon),
          kills,
          sharePercent: totalWeaponKills > 0 ? round((kills / totalWeaponKills) * 100, 1) : 0,
        }))
        .sort((a, b) => b.kills - a.kills)
        .slice(0, 8),
      economyWinRate: [...economy.entries()]
        .map(([economyType, cell]) => ({
          economyType,
          rounds: cell.rounds,
          wins: cell.wins,
          winRatePercent: cell.rounds > 0 ? round((cell.wins / cell.rounds) * 100, 1) : null,
        }))
        .sort((a, b) => a.economyType.localeCompare(b.economyType)),
      matches,
    };
  }) as [TeamComparisonSide, TeamComparisonSide];
  const radar = [
    {
      metric: 'rr',
      label: 'RR',
      a: averageNullable(sides[0].players.map((row) => row.rr)),
      b: averageNullable(sides[1].players.map((row) => row.rr)),
    },
    {
      metric: 'adr',
      label: 'ADR',
      a: averageNullable(sides[0].players.map((row) => row.adr)),
      b: averageNullable(sides[1].players.map((row) => row.adr)),
    },
    {
      metric: 'kast',
      label: 'KAST',
      a: averageNullable(sides[0].players.map((row) => row.kast)),
      b: averageNullable(sides[1].players.map((row) => row.kast)),
    },
    {
      metric: 'kpr',
      label: 'KPR',
      a: averageNullable(sides[0].players.map((row) => row.kpr)),
      b: averageNullable(sides[1].players.map((row) => row.kpr)),
    },
    {
      metric: 'dpr',
      label: 'DPR',
      a: averageNullable(sides[0].players.map((row) => row.dpr)),
      b: averageNullable(sides[1].players.map((row) => row.dpr)),
    },
  ].map((row) => ({
    ...row,
    delta: row.a != null && row.b != null ? round(row.a - row.b, 2) : null,
  }));
  return {
    version: 'cs2-demo-analysis-kit/team-comparison-0.2',
    teams: sides,
    radar,
    availableTeams,
  };
}

export function buildTeamComparison(
  inputs: TeamComparisonInput[],
  requestedPair?: [string, string],
): TeamComparisonModel {
  const ratingRows: SeasonCohortFactRow[] = inputs.flatMap(({ matchId, pkg, performanceFacts }) => {
    const facts = performanceFacts ?? buildPlayerRoundPerformanceFacts(pkg);
    const signals = deriveRRSignals(pkg, facts, buildRatingSpatialContext(pkg));
    const indicators = new Map(deriveRRIndicators(pkg, facts).map((row) => [row.steamId64, row]));
    const players = new Map(pkg.players.map((player) => [player.steamId64, player]));
    return signals.flatMap((signal) => {
      const player = players.get(signal.steamId64);
      const indicator = indicators.get(signal.steamId64);
      return player && indicator
        ? [
            {
              matchId,
              sourceSchemaVersion: pkg.manifest.schemaVersion,
              sourceDemoHash: pkg.manifest.demo?.hash ?? null,
              steamId64: player.steamId64,
              playerName: player.name,
              teamKey: player.teamKey,
              signals: signal,
              indicators: indicator,
              weaponHighlight: null,
            },
          ]
        : [];
    });
  });
  return buildTeamComparisonFromFacts(
    inputs.map(extractTeamComparisonFacts),
    requestedPair,
    ratingRows,
  );
}

export function buildTeamOverviewFromFacts(
  inputs: TeamComparisonFacts[],
  teamName: string,
  roleMatrices: TeamMapRoleMatrix[] = [],
  ratingRows: SeasonCohortFactRow[] = [],
): TeamOverviewModel | null {
  const opponent =
    inputs
      .flatMap((input) => [
        input.teamEntityKeys?.teamA ?? input.teams.teamA,
        input.teamEntityKeys?.teamB ?? input.teams.teamB,
      ])
      .find((name) => name !== teamName) ?? teamName;
  const comparison = buildTeamComparisonFromFacts(inputs, [teamName, opponent], ratingRows);
  const side = comparison.teams.find((row) => (row.teamKey ?? row.teamName) === teamName);
  if (!side) return null;

  const maps = new Map<
    string,
    {
      mapName: string;
      matches: number;
      wins: number;
      losses: number;
      roundsWon: number;
      roundsLost: number;
    }
  >();
  let roundsWon = 0;
  let roundsLost = 0;
  const countedMaps = new Set<string>();
  for (const match of side.matches) {
    const row = maps.get(match.mapName) ?? {
      mapName: match.mapName,
      matches: 0,
      wins: 0,
      losses: 0,
      roundsWon: 0,
      roundsLost: 0,
    };
    if (!countedMaps.has(match.matchId)) row.matches += 1;
    countedMaps.add(match.matchId);
    row.wins += match.won ? 1 : 0;
    row.losses += match.won ? 0 : 1;
    row.roundsWon += match.roundsWon;
    row.roundsLost += match.roundsLost;
    roundsWon += match.roundsWon;
    roundsLost += match.roundsLost;
    maps.set(match.mapName, row);
  }
  return {
    version: 'cs2-demo-analysis-kit/team-overview-0.2',
    teamName: side.teamName,
    matchCount: side.matchCount,
    wins: side.matches.filter((match) => match.won).length,
    losses: side.matches.filter((match) => !match.won).length,
    roundsWon,
    roundsLost,
    maps: [...maps.values()].sort(
      (a, b) => b.matches - a.matches || a.mapName.localeCompare(b.mapName),
    ),
    roster: side.players,
    weaponPreference: side.weaponPreference,
    economyWinRate: side.economyWinRate,
    matches: side.matches,
    roleMatrixSummary: roleMatrices
      .filter((matrix) => matrix.teamKey === teamName)
      .map((matrix) => ({
        mapName: matrix.mapName,
        side: matrix.side,
        status: matrix.status,
        positionConcentration: matrix.positionConcentration,
        unstableCoverage: matrix.unstableCoverage,
      }))
      .sort((a, b) => a.mapName.localeCompare(b.mapName) || a.side.localeCompare(b.side)),
  };
}

function killWeaponLabel(weapon: string): string {
  return weapon.toLowerCase().replace(/^weapon_/, '');
}
