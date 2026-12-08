import { describe, expect, it } from 'vitest';
import type { RoundFact, WeaponMapFacts } from '@cs2-toolkit/stats';
import type { TournamentFacts } from './tournament.js';
import { buildTournamentInsightsFromFacts } from './tournament.js';

const rounds: RoundFact[] = [
  {
    roundNumber: 1,
    teamAEconomy: 'pistol',
    teamBEconomy: 'pistol',
    winnerTeamKey: 'teamA',
    winnerSide: 't',
  },
  {
    roundNumber: 3,
    teamAEconomy: 'eco',
    teamBEconomy: 'full',
    winnerTeamKey: 'teamA',
    winnerSide: 'ct',
  },
  {
    roundNumber: 4,
    teamAEconomy: 'semi',
    teamBEconomy: 'full',
    winnerTeamKey: 'teamB',
    winnerSide: 't',
  },
  {
    roundNumber: 5,
    teamAEconomy: 'force',
    teamBEconomy: 'full',
    winnerTeamKey: 'teamA',
    winnerSide: 'ct',
  },
];

function factsForMap(mapName: string): TournamentFacts {
  const teamEntityKeys = { teamA: 'team-alpha', teamB: 'team-bravo' };
  const weaponMapFacts: WeaponMapFacts = {
    semanticProfile: 'test-profile',
    analysisVersion: 'test-version',
    mapKey: `weapon:${mapName}`,
    matchKey: 'match-1',
    mapName,
    playerWeapons: [],
  };

  const zeroManAdvantage = {
    '5v4': { opportunities: 0, wins: 0 },
    '4v5': { opportunities: 0, wins: 0 },
    '5v3': { opportunities: 0, wins: 0 },
    '3v5': { opportunities: 0, wins: 0 },
  };

  return {
    matchId: 'match-1',
    mapName,
    teamEntityKeys,
    playerEntityKeys: {},
    players: [],
    rounds: [...rounds],
    manAdvantage: { teamA: zeroManAdvantage, teamB: zeroManAdvantage },
    teams: { teamA: 'Alpha', teamB: 'Bravo' },
    weaponMapFacts,
  };
}

describe('buildTournamentInsightsFromFacts', () => {
  it('aggregates shared round stats and keeps unique match counts across maps', () => {
    const insights = buildTournamentInsightsFromFacts([
      factsForMap('de_nuke'),
      factsForMap('de_ancient'),
    ]);
    const alpha = insights.teamEconomySummaries.find((team) => team.teamEntityKey === 'team-alpha');

    expect(insights.matchCount).toBe(1);
    expect(insights.roundCount).toBe(rounds.length * 2);
    expect(insights.teamPistols.find((team) => team.teamEntityKey === 'team-alpha')).toMatchObject({
      pistolRounds: 2,
      pistolWins: 2,
      conversionRounds: 0,
    });
    expect(insights.economyVsFull).toEqual({
      eco: { opportunities: 2, wins: 2, winRatePercent: 100 },
      semi: { opportunities: 2, wins: 0, winRatePercent: 0 },
      force: { opportunities: 2, wins: 2, winRatePercent: 100 },
    });
    expect(insights.ecoSemiUpset).toEqual({
      opportunities: 4,
      wins: 2,
      winRatePercent: 50,
    });
    expect(alpha).toMatchObject({
      economyVsFull: {
        eco: { opportunities: 2, wins: 2, winRatePercent: 100 },
        semi: { opportunities: 2, wins: 0, winRatePercent: 0 },
        force: { opportunities: 2, wins: 2, winRatePercent: 100 },
      },
      ecoSemiUpset: { opportunities: 4, wins: 2, winRatePercent: 50 },
    });
  });
});
