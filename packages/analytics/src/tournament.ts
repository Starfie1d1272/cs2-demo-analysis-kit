import type { TeamKey } from '@cs2dak/contract';
import { aggregateMapStats, aggregatePerformanceStats } from '@cs2-toolkit/stats';
import type {
  EconomyVsFull,
  EntityLabels,
  ManAdvantage,
  ManAdvantageCounts,
  MapRoundFacts,
  PerformanceMapFacts,
  RatioSample,
  WinLossCount,
} from '@cs2-toolkit/stats';
import {
  buildPlayerRoundPerformanceFacts,
  extractTournamentSourceFacts,
  observedTournamentIdentity,
  projectTournamentMapFacts,
  projectTournamentPerformanceMapFacts,
  type TournamentIdentity,
  type TournamentSourceFacts,
} from '@cs2dak/core';
import { displayWeaponName } from '@cs2dak/presentation';
import { round } from './season-metrics.js';
import type { SeasonInsightsDemo } from './insights.js';

export interface TournamentMapStat {
  mapName: string;
  matches: number;
  tWinRatePercent: number;
  ctWinRatePercent: number;
  pistolTWinRatePercent: number | null;
}

export interface TournamentWeaponStat {
  weapon: string;
  label: string;
  kills: number;
  headshotPercent: number | null;
  topPlayerName: string | null;
  topPlayerKills: number;
}

export interface TournamentTeamPistolStat {
  teamEntityKey: string;
  teamName: string;
  pistolRounds: number;
  pistolWins: number;
  winRatePercent: number | null;
  conversionRounds: number;
  conversionWins: number;
  conversionPercent: number | null;
  /** 反转换机会数：对手赢下手枪局且存在下一回合的次数。 */
  breakRounds: number;
  /** 反转换：对手赢手枪局后，该队赢了下一回合的次数。 */
  breakWins: number;
  breakRatePercent: number | null;
}

export interface TournamentWinRateStat {
  opportunities: number;
  wins: number;
  winRatePercent: number | null;
}

export interface TournamentEcoUpsetStat extends TournamentWinRateStat {
  teamEntityKey: string;
  teamName: string;
}

export type TournamentEconomyVsFullStat = TournamentWinRateStat;

export type TournamentEconomyVsFullSummary = Record<EconomyVsFull, TournamentEconomyVsFullStat>;

export interface TournamentManAdvantageStat {
  advantageAlive: number;
  disadvantageAlive: number;
  advantageLabel: string;
  disadvantageLabel: string;
  opportunities: number;
  advantageWins: number;
  advantageConversionPercent: number | null;
  disadvantageWins: number;
  disadvantageConversionPercent: number | null;
}

export interface TournamentTeamManAdvantageState {
  advantageAlive: number;
  disadvantageAlive: number;
  advantageLabel: string;
  disadvantageLabel: string;
  advantageOpportunities: number;
  advantageWins: number;
  advantageConversionPercent: number | null;
  disadvantageOpportunities: number;
  disadvantageWins: number;
  disadvantageConversionPercent: number | null;
}

export interface TournamentTeamManAdvantageStat {
  teamEntityKey: string;
  teamName: string;
  states: TournamentTeamManAdvantageState[];
}

export interface TournamentTeamEconomySummary {
  teamEntityKey: string;
  teamName: string;
  maps: number;
  rounds: number;
  roundWins: number;
  roundWinPercent: number | null;
  pistol: {
    rounds: number;
    wins: number;
    winRatePercent: number | null;
  };
  round2: {
    conversionRounds: number;
    conversionWins: number;
    conversionPercent: number | null;
    breakRounds: number;
    breakWins: number;
    breakRatePercent: number | null;
  };
  economyVsFull: TournamentEconomyVsFullSummary;
  ecoSemiUpset: TournamentWinRateStat;
  manAdvantage: TournamentTeamManAdvantageStat;
}

export interface TournamentInsights {
  matchCount: number;
  roundCount: number;
  maps: TournamentMapStat[];
  weaponKills: TournamentWeaponStat[];
  teamPistols: TournamentTeamPistolStat[];
  economyVsFull: TournamentEconomyVsFullSummary;
  ecoSemiUpset: TournamentWinRateStat;
  ecoUpsets: TournamentEcoUpsetStat[];
  manAdvantageConversions: TournamentManAdvantageStat[];
  teamManAdvantageConversions: TournamentTeamManAdvantageStat[];
  teamEconomySummaries: TournamentTeamEconomySummary[];
  /** 全部回合的 T / CT 胜率（0-100）。 */
  tWinRatePercent: number;
  ctWinRatePercent: number;
  /** 手枪局赢家把下一回合也拿下的比率。 */
  pistolConversionPercent: number | null;
}

/** Stored single-map facts, including the performance facts required by the stats aggregator. */
export interface TournamentFacts extends TournamentSourceFacts {
  teams: Record<TeamKey, string>;
  players: Array<{ steamId64: string; name: string; teamKey: TeamKey }>;
  performanceMapFacts: PerformanceMapFacts;
}

export function extractTournamentFacts(
  input: SeasonInsightsDemo,
  suppliedPerformanceFacts?: ReturnType<typeof buildPlayerRoundPerformanceFacts>,
  identity: TournamentIdentity = input.tournamentIdentity ??
    observedTournamentIdentity(input.matchId, input.pkg.players),
): TournamentFacts {
  const performanceFacts =
    suppliedPerformanceFacts ??
    input.performanceFacts ??
    buildPlayerRoundPerformanceFacts(input.pkg);
  const analysisInput = { ...input, performanceFacts };
  const facts = extractTournamentSourceFacts(analysisInput, identity, performanceFacts);
  return {
    ...facts,
    teams: {
      teamA: input.pkg.match.teamA.name ?? 'Team A',
      teamB: input.pkg.match.teamB.name ?? 'Team B',
    },
    players: input.pkg.players.map((player) => ({
      steamId64: player.steamId64,
      name: player.name,
      teamKey: player.teamKey,
    })),
    performanceMapFacts: projectTournamentPerformanceMapFacts(analysisInput, identity),
  };
}

function mergeLabels(target: EntityLabels, source: EntityLabels): void {
  for (const kind of ['teams', 'players'] as const) {
    if (!source[kind]) continue;
    const labels = target[kind] ?? (target[kind] = {});
    for (const [entityKey, label] of Object.entries(source[kind]!)) {
      if (labels[entityKey] == null || label.localeCompare(labels[entityKey]!) < 0)
        labels[entityKey] = label;
    }
  }
}

function labelsForFacts(facts: TournamentFacts): EntityLabels {
  return {
    teams: {
      [facts.teamEntityKeys.teamA]: facts.teams.teamA,
      [facts.teamEntityKeys.teamB]: facts.teams.teamB,
    },
    players: Object.fromEntries(
      facts.players.map((player) => [facts.playerEntityKeys[player.steamId64]!, player.name]),
    ),
  };
}

function percent(sample: RatioSample): number | null {
  return sample.value == null ? null : round(sample.value * 100, 1);
}

function countStat(count: WinLossCount, rate: RatioSample): TournamentWinRateStat {
  return {
    opportunities: count.opportunities,
    wins: count.wins,
    winRatePercent: percent(rate),
  };
}

const ECONOMY_VS_FULL_TYPES = ['eco', 'semi', 'force'] as const satisfies readonly EconomyVsFull[];

function projectEconomyVsFull(
  counts: Record<EconomyVsFull, WinLossCount>,
  rates: Record<EconomyVsFull, RatioSample>,
): TournamentEconomyVsFullSummary {
  return Object.fromEntries(
    ECONOMY_VS_FULL_TYPES.map((economy) => [economy, countStat(counts[economy], rates[economy])]),
  ) as TournamentEconomyVsFullSummary;
}

function teamManAdvantageState(
  counts: ManAdvantageCounts,
  advantageKey: ManAdvantage,
  disadvantageKey: ManAdvantage,
  advantageAlive: number,
  disadvantageAlive: number,
  rates: ReturnType<typeof aggregateMapStats>['teams'][number]['manAdvantageWinRates'],
): TournamentTeamManAdvantageState {
  const advantage = counts[advantageKey];
  const disadvantage = counts[disadvantageKey];
  return {
    advantageAlive,
    disadvantageAlive,
    advantageLabel: `${advantageAlive}v${disadvantageAlive}`,
    disadvantageLabel: `${disadvantageAlive}v${advantageAlive}`,
    advantageOpportunities: advantage.opportunities,
    advantageWins: advantage.wins,
    advantageConversionPercent: percent(rates[advantageKey]),
    disadvantageOpportunities: disadvantage.opportunities,
    disadvantageWins: disadvantage.wins,
    disadvantageConversionPercent: percent(rates[disadvantageKey]),
  };
}

function projectManAdvantageRows(
  analytics: ReturnType<typeof aggregateMapStats>,
): TournamentManAdvantageStat[] {
  return (
    [
      ['5v4', 5, 4],
      ['5v3', 5, 3],
    ] as const
  )
    .filter(([key]) => analytics.totals.manAdvantage[key].opportunities > 0)
    .map(([key, advantageAlive, disadvantageAlive]) => {
      const disadvantageKey = `${disadvantageAlive}v${advantageAlive}` as ManAdvantage;
      const advantage = analytics.totals.manAdvantage[key];
      const disadvantage = analytics.totals.manAdvantage[disadvantageKey];
      return {
        advantageAlive,
        disadvantageAlive,
        advantageLabel: `${advantageAlive}v${disadvantageAlive}`,
        disadvantageLabel: `${disadvantageAlive}v${advantageAlive}`,
        opportunities: advantage.opportunities,
        advantageWins: advantage.wins,
        advantageConversionPercent: percent(analytics.totals.manAdvantageWinRates[key]),
        disadvantageWins: disadvantage.wins,
        disadvantageConversionPercent: percent(
          analytics.totals.manAdvantageWinRates[disadvantageKey],
        ),
      };
    });
}

function projectTeamManAdvantage(
  team: ReturnType<typeof aggregateMapStats>['teams'][number],
): TournamentTeamManAdvantageStat {
  const state54 = teamManAdvantageState(
    team.manAdvantage,
    '5v4',
    '4v5',
    5,
    4,
    team.manAdvantageWinRates,
  );
  const state53 = teamManAdvantageState(
    team.manAdvantage,
    '5v3',
    '3v5',
    5,
    3,
    team.manAdvantageWinRates,
  );
  const states = [state54, state53].filter(
    (state) => state.advantageOpportunities > 0 || state.disadvantageOpportunities > 0,
  );
  return { teamEntityKey: team.team.entityKey, teamName: team.team.displayName, states };
}

function projectTournamentInsights(
  analytics: ReturnType<typeof aggregateMapStats>,
  performance: ReturnType<typeof aggregatePerformanceStats>,
): TournamentInsights {
  const maps = analytics.maps.map((map) => ({
    mapName: map.mapName,
    matches: map.mapCount,
    tWinRatePercent: percent(map.sideWinRates.t) ?? 0,
    ctWinRatePercent: percent(map.sideWinRates.ct) ?? 0,
    pistolTWinRatePercent: percent(map.pistolSideWinRates.t),
  }));
  const teamPistols = analytics.teams
    .filter((team) => team.pistol.opportunities > 0)
    .map((team) => ({
      teamEntityKey: team.team.entityKey,
      teamName: team.team.displayName,
      pistolRounds: team.pistol.opportunities,
      pistolWins: team.pistol.wins,
      winRatePercent: percent(team.pistolWinRate),
      conversionRounds: team.round2.conversion.opportunities,
      conversionWins: team.round2.conversion.wins,
      conversionPercent: percent(team.round2.conversionRate),
      breakRounds: team.round2.break.opportunities,
      breakWins: team.round2.break.wins,
      breakRatePercent: percent(team.round2.breakRate),
    }))
    .sort((a, b) => b.pistolWins - a.pistolWins || a.teamName.localeCompare(b.teamName));
  const ecoUpsets = analytics.teams
    .map((team) => ({
      teamEntityKey: team.team.entityKey,
      teamName: team.team.displayName,
      opportunities: team.ecoSemiUpset.opportunities,
      wins: team.ecoSemiUpset.wins,
      winRatePercent: percent(team.ecoSemiUpsetWinRate),
    }))
    .filter((row) => row.opportunities > 0)
    .sort(
      (a, b) =>
        b.wins - a.wins ||
        b.opportunities - a.opportunities ||
        a.teamName.localeCompare(b.teamName),
    );
  const teamManAdvantageConversions = analytics.teams
    .map(projectTeamManAdvantage)
    .filter((team) => team.states.length > 0)
    .sort((a, b) => a.teamName.localeCompare(b.teamName));
  const teamEconomySummaries = analytics.teams
    .map((team) => ({
      teamEntityKey: team.team.entityKey,
      teamName: team.team.displayName,
      maps: team.mapCount,
      rounds: team.rounds,
      roundWins: team.roundWins,
      roundWinPercent: percent(team.roundWinRate),
      pistol: {
        rounds: team.pistol.opportunities,
        wins: team.pistol.wins,
        winRatePercent: percent(team.pistolWinRate),
      },
      round2: {
        conversionRounds: team.round2.conversion.opportunities,
        conversionWins: team.round2.conversion.wins,
        conversionPercent: percent(team.round2.conversionRate),
        breakRounds: team.round2.break.opportunities,
        breakWins: team.round2.break.wins,
        breakRatePercent: percent(team.round2.breakRate),
      },
      economyVsFull: projectEconomyVsFull(team.economyVsFull, team.economyVsFullWinRates),
      ecoSemiUpset: countStat(team.ecoSemiUpset, team.ecoSemiUpsetWinRate),
      manAdvantage: projectTeamManAdvantage(team),
    }))
    .sort(
      (a, b) =>
        (b.roundWinPercent ?? -1) - (a.roundWinPercent ?? -1) ||
        a.teamName.localeCompare(b.teamName),
    );
  const economyVsFull = projectEconomyVsFull(
    analytics.totals.economyVsFull,
    analytics.totals.economyVsFullWinRates,
  );
  const ecoSemiUpset = countStat(
    analytics.totals.ecoSemiUpset,
    analytics.totals.ecoSemiUpsetWinRate,
  );
  const weaponKills = performance.weapons.slice(0, 10).map((weapon) => ({
    weapon: weapon.weapon,
    label: displayWeaponName(weapon.weapon),
    kills: weapon.kills,
    headshotPercent: percent(weapon.headshotRate),
    topPlayerName: weapon.topPlayer?.displayName ?? null,
    topPlayerKills: weapon.topPlayer?.kills ?? 0,
  }));
  return {
    matchCount: analytics.totals.matchCount,
    roundCount: analytics.totals.roundCount,
    maps,
    weaponKills,
    teamPistols,
    economyVsFull,
    ecoSemiUpset,
    ecoUpsets,
    manAdvantageConversions: projectManAdvantageRows(analytics),
    teamManAdvantageConversions,
    teamEconomySummaries,
    tWinRatePercent: percent(analytics.totals.sideWinRates.t) ?? 0,
    ctWinRatePercent: percent(analytics.totals.sideWinRates.ct) ?? 0,
    pistolConversionPercent: percent(analytics.totals.round2.conversionRate),
  };
}

export function buildTournamentInsightsFromFacts(demos: TournamentFacts[]): TournamentInsights {
  const labels: EntityLabels = {};
  const mapFacts: MapRoundFacts[] = [];
  const performanceFacts: PerformanceMapFacts[] = [];
  for (const demo of demos) {
    mapFacts.push(projectTournamentMapFacts(demo));
    performanceFacts.push(demo.performanceMapFacts);
    mergeLabels(labels, labelsForFacts(demo));
  }
  const mapStats = aggregateMapStats(mapFacts, { labels });
  const performanceStats = aggregatePerformanceStats(performanceFacts, { labels });
  return projectTournamentInsights(mapStats, performanceStats);
}

export function buildTournamentInsights(demos: SeasonInsightsDemo[]): TournamentInsights {
  return buildTournamentInsightsFromFacts(demos.map((demo) => extractTournamentFacts(demo)));
}
