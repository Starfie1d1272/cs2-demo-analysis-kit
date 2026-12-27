import { describe, expect, it } from 'vitest';
import type { DemoPackage } from '@cs2dak/contract';
import { collectRoundStats, type RoundFact } from '@cs2-toolkit/stats';
import {
  extractTournamentSourceFacts,
  projectTournamentMapFacts,
  type TournamentIdentity,
} from './tournament-facts.js';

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

describe('extractTournamentSourceFacts & projectTournamentMapFacts', () => {
  it('freezes manpower advantage counts without persisting manState and projects MapRoundFacts', () => {
    const players = [
      ...Array.from({ length: 5 }, (_, index) => ({
        steamId64: `7656119800000000${index}`,
        name: `A${index}`,
        teamKey: 'teamA' as const,
      })),
      ...Array.from({ length: 5 }, (_, index) => ({
        steamId64: `7656119800000001${index}`,
        name: `B${index}`,
        teamKey: 'teamB' as const,
      })),
    ];
    const pkg = {
      manifest: { schemaVersion: 'cs2-demo-format/3.1', tickrate: 64, files: {} },
      match: { mapName: 'de_nuke' },
      players,
      rounds: rounds.map((row) => ({
        ...row,
        startTick: row.roundNumber * 1000,
        freezeEndTick: row.roundNumber * 1000 + 100,
        endTick: row.roundNumber * 1000 + 900,
        teamASide: row.winnerTeamKey === 'teamA' ? row.winnerSide : row.winnerSide === 'ct' ? 't' : 'ct',
        teamBSide: row.winnerTeamKey === 'teamB' ? row.winnerSide : row.winnerSide === 'ct' ? 't' : 'ct',
      })),
      kills: [
        {
          roundNumber: 3,
          tick: 3200,
          killerIndex: 0,
          assisterIndex: null,
          flashAssist: false,
          flashAssisterIndex: null,
          victimIndex: 5,
          weapon: 'ak47',
          headshot: true,
        },
        {
          roundNumber: 3,
          tick: 3300,
          killerIndex: 0,
          assisterIndex: null,
          flashAssist: false,
          flashAssisterIndex: null,
          victimIndex: 6,
          weapon: 'ak47',
          headshot: false,
        },
      ],
      damages: [],
      blinds: [],
      bombs: [],
    } as unknown as DemoPackage;
    const identity: TournamentIdentity = {
      teamEntityKeys: { teamA: 'team-alpha', teamB: 'team-bravo' },
      playerEntityKeys: Object.fromEntries(players.map((p) => [p.steamId64, `steam:${p.steamId64}`])),
    };

    const facts = extractTournamentSourceFacts({ matchId: 'match-1', pkg }, identity);
    expect('manState' in facts).toBe(false);

    const projected = projectTournamentMapFacts(facts);
    expect(projected.rounds).toEqual(rounds);

    const roundStats = collectRoundStats(projected.rounds);
    expect(roundStats.teams.teamA.pistol).toEqual({ opportunities: 1, wins: 1 });
    expect(roundStats.teams.teamB.pistol).toEqual({ opportunities: 1, wins: 0 });
    expect(roundStats.teams.teamA.round2.conversion).toEqual({ opportunities: 0, wins: 0 });
    expect(roundStats.teams.teamB.round2.break).toEqual({ opportunities: 0, wins: 0 });
    expect(roundStats.teams.teamA.ecoSemiUpset).toEqual({ opportunities: 2, wins: 1 });
    expect(roundStats.teams.teamA.economyVsFull.force).toEqual({ opportunities: 1, wins: 1 });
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
