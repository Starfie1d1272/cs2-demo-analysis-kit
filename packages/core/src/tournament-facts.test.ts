import { describe, expect, it } from 'vitest';
import { collectRoundStats, type RoundFact } from '@cs2-toolkit/stats';
import type { PlayerRoundManStateFact } from './performance-facts.js';
import { projectTournamentMapFacts, type TournamentSourceFacts } from './tournament-facts.js';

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

function manState(
  roundNumber: number,
  advantageAlive: number,
  disadvantageAlive: number,
): PlayerRoundManStateFact {
  return {
    roundNumber,
    tick: advantageAlive,
    killerSteamId64: 'killer',
    killerTeamKey: 'teamA',
    victimSteamId64: `victim-${roundNumber}-${advantageAlive}`,
    victimTeamKey: 'teamB',
    advantageTeamKey: 'teamA',
    advantageAlive,
    disadvantageAlive,
    preAdvantageTeamKey: 'teamA',
    preAdvantageAlive: 5,
    preDisadvantageAlive: 5,
  };
}

describe('projectTournamentMapFacts', () => {
  it('uses shared round counts and preserves frozen manpower advantage counts', () => {
    const facts: TournamentSourceFacts = {
      matchId: 'match-1',
      mapName: 'de_nuke',
      teamEntityKeys: { teamA: 'team-alpha', teamB: 'team-bravo' },
      playerEntityKeys: {},
      players: [],
      rounds: [...rounds],
      manState: [manState(3, 5, 4), manState(3, 5, 3)],
    };

    const projected = projectTournamentMapFacts(facts);
    const roundStats = collectRoundStats(projected.rounds);

    expect(projected.rounds).toEqual(rounds);
    expect(roundStats.teams.teamA.pistol).toEqual({ opportunities: 1, wins: 1 });
    expect(roundStats.teams.teamB.pistol).toEqual({ opportunities: 1, wins: 0 });
    expect(roundStats.teams.teamA.round2.conversion).toEqual({
      opportunities: 0,
      wins: 0,
    });
    expect(roundStats.teams.teamB.round2.break).toEqual({ opportunities: 0, wins: 0 });
    expect(roundStats.teams.teamA.ecoSemiUpset).toEqual({
      opportunities: 2,
      wins: 1,
    });
    expect(roundStats.teams.teamA.economyVsFull.force).toEqual({
      opportunities: 1,
      wins: 1,
    });
    expect(projected.manAdvantage?.teamA).toMatchObject({
      '5v4': { opportunities: 1, wins: 1 },
      '5v3': { opportunities: 1, wins: 1 },
    });
    expect(projected.manAdvantage?.teamB).toMatchObject({
      '4v5': { opportunities: 1, wins: 0 },
      '3v5': { opportunities: 1, wins: 0 },
    });
  });
});
