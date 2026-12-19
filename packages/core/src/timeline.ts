import type { DemoPackage, EconomyPoint, HeatmapPoint, TimelineFact } from '@cs2dak/contract';
import { round } from './utils.js';
import { createResolverFromPackage } from './resolve.js';

export interface RoundBombLifecycle {
  plant: DemoPackage['bombs'][number];
  defuseTick: number | null;
  explodeTick: number | null;
}

/**
 * Canonical C4 lifecycle matcher for a single round.
 * Sorts bomb events by tick before matching the first plant and its subsequent
 * defuse/explosion. Pass `maxPlantTick` (e.g. `round.endTick`) for in-round
 * tactical consumers so post-round plants are excluded.
 */
export function selectRoundBombLifecycle(
  events: readonly DemoPackage['bombs'][number][],
  maxPlantTick?: number,
): RoundBombLifecycle | null {
  const sorted = [...events].sort((a, b) => a.tick - b.tick);
  const plant = sorted.find(
    (event) =>
      event.type === 'planted' && (maxPlantTick === undefined || event.tick <= maxPlantTick),
  );
  if (!plant) return null;
  const resolution = sorted.find(
    (event) => (event.type === 'defused' || event.type === 'exploded') && event.tick >= plant.tick,
  );
  return {
    plant,
    defuseTick: resolution?.type === 'defused' ? resolution.tick : null,
    explodeTick: resolution?.type === 'exploded' ? resolution.tick : null,
  };
}

export function buildTimeline(pkg: DemoPackage): TimelineFact[] {
  const resolver = createResolverFromPackage(pkg);
  const roundsByNumber = new Map(pkg.rounds.map((row) => [row.roundNumber, row]));
  const tickrate =
    Number.isFinite(pkg.match.tickrate) && pkg.match.tickrate > 0 ? pkg.match.tickrate : 64;

  const killEvents = pkg.kills.map<TimelineFact>((kill, index) => {
    const killer = resolver.byIndexOrNull(kill.killerIndex);
    const victim = resolver.byIndex(kill.victimIndex);
    return {
      id: `kill-${index}`,
      roundNumber: kill.roundNumber,
      tick: kill.tick,
      timeSeconds: tickToRoundSeconds(roundsByNumber, tickrate, kill.roundNumber, kill.tick),
      type: 'kill',
      teamKey: killer?.teamKey ?? null,
      detail: {
        killerName: killer?.name ?? null,
        victimName: victim.name,
      },
    };
  });

  const bombEvents = pkg.bombs.map<TimelineFact>((bomb, index) => {
    const actor = resolver.byIndexOrNull(bomb.actorIndex);
    return {
      id: `bomb-${index}`,
      roundNumber: bomb.roundNumber,
      tick: bomb.tick,
      timeSeconds: tickToRoundSeconds(roundsByNumber, tickrate, bomb.roundNumber, bomb.tick),
      type: 'bomb',
      teamKey: actor?.teamKey ?? null,
      detail: {
        action: bomb.type,
        actorName: actor?.name ?? null,
        site: bomb.site,
      },
    };
  });

  const grenadeEvents = pkg.grenades.map<TimelineFact>((grenade, index) => {
    const thrower = resolver.byIndex(grenade.throwerIndex);
    return {
      id: `grenade-${index}`,
      roundNumber: grenade.roundNumber,
      tick: grenade.effectTick,
      timeSeconds: tickToRoundSeconds(
        roundsByNumber,
        tickrate,
        grenade.roundNumber,
        grenade.effectTick,
      ),
      type: 'grenade',
      teamKey: thrower.teamKey,
      detail: {
        grenadeType: grenade.grenade,
        throwerName: thrower.name,
      },
    };
  });

  const roundEvents = pkg.rounds.map<TimelineFact>((roundRow) => ({
    id: `round-end-${roundRow.roundNumber}`,
    roundNumber: roundRow.roundNumber,
    tick: roundRow.endTick,
    timeSeconds: tickToRoundSeconds(
      roundsByNumber,
      tickrate,
      roundRow.roundNumber,
      roundRow.endTick,
    ),
    type: 'round-end',
    teamKey: roundRow.winnerTeamKey,
    detail: {
      winnerSide: roundRow.winnerSide,
      endReason: roundRow.endReason,
    },
  }));

  return [...killEvents, ...bombEvents, ...grenadeEvents, ...roundEvents].sort(
    (a, b) =>
      a.roundNumber - b.roundNumber ||
      a.tick - b.tick ||
      eventSortWeight(a.type) - eventSortWeight(b.type),
  );
}

export function buildEconomy(pkg: DemoPackage): EconomyPoint[] {
  const resolver = createResolverFromPackage(pkg);
  return pkg.rounds.map((roundRow) => {
    const rows = pkg.playerEconomies.filter((row) => row.roundNumber === roundRow.roundNumber);
    const sumForTeam = (teamKey: 'teamA' | 'teamB') =>
      rows
        .filter((row) => resolver.byIndexOrNull(row.playerIndex)?.teamKey === teamKey)
        .reduce((sum, row) => sum + row.equipmentValue, 0);
    const teamA = sumForTeam('teamA');
    const teamB = sumForTeam('teamB');

    return {
      roundNumber: roundRow.roundNumber,
      teamA,
      teamB,
      advantage: teamA - teamB,
      teamAEconomy: roundRow.teamAEconomy,
      teamBEconomy: roundRow.teamBEconomy,
      winnerTeamKey: roundRow.winnerTeamKey,
    };
  });
}

export function buildHeatmap(pkg: DemoPackage): HeatmapPoint[] {
  const resolver = createResolverFromPackage(pkg);
  const roundSides = new Map(
    pkg.rounds.map((r) => [r.roundNumber, { teamA: r.teamASide, teamB: r.teamBSide }]),
  );
  const sideFor = (teamKey: string | null, roundNumber: number): 'ct' | 't' | null => {
    if (!teamKey) return null;
    const s = roundSides.get(roundNumber);
    if (!s) return null;
    return teamKey === 'teamA' ? s.teamA : s.teamB;
  };

  const kills = pkg.kills.flatMap<HeatmapPoint>((kill) => {
    const victimPlayer = resolver.byIndexOrNull(kill.victimIndex);
    const killerPlayer = resolver.byIndexOrNull(kill.killerIndex);
    const victimTeamKey = victimPlayer?.teamKey ?? null;
    const killerTeamKey = killerPlayer?.teamKey ?? null;
    const out: HeatmapPoint[] = [
      {
        x: kill.victimPosition.x,
        y: kill.victimPosition.y,
        z: kill.victimPosition.z,
        roundNumber: kill.roundNumber,
        teamKey: victimTeamKey,
        steamId64: victimPlayer?.steamId64 ?? null,
        side: sideFor(victimTeamKey, kill.roundNumber),
        kind: 'death',
        grenadeType: null,
      },
    ];
    if (kill.killerPosition) {
      out.push({
        x: kill.killerPosition.x,
        y: kill.killerPosition.y,
        z: kill.killerPosition.z,
        roundNumber: kill.roundNumber,
        teamKey: killerTeamKey,
        steamId64: killerPlayer?.steamId64 ?? null,
        side: sideFor(killerTeamKey, kill.roundNumber),
        kind: 'kill',
        grenadeType: null,
      });
    }
    return out;
  });

  const grenades = pkg.grenades.map<HeatmapPoint>((grenade) => {
    const thrower = resolver.byIndexOrNull(grenade.throwerIndex);
    return {
      x: grenade.effectPosition.x,
      y: grenade.effectPosition.y,
      z: grenade.effectPosition.z,
      roundNumber: grenade.roundNumber,
      teamKey: thrower?.teamKey ?? null,
      steamId64: thrower?.steamId64 ?? null,
      side: sideFor(thrower?.teamKey ?? null, grenade.roundNumber),
      kind: 'grenade',
      grenadeType: grenade.grenade,
    };
  });

  return [...kills, ...grenades].filter((point) => point.x !== 0 || point.y !== 0);
}

function tickToRoundSeconds(
  roundsByNumber: ReadonlyMap<number, DemoPackage['rounds'][number]>,
  tickrate: number,
  roundNumber: number,
  tick: number,
): number {
  const roundRow = roundsByNumber.get(roundNumber);
  if (!roundRow) {
    return 0;
  }
  return round(Math.max(0, tick - roundRow.freezeEndTick) / tickrate, 2);
}

function eventSortWeight(type: TimelineFact['type']): number {
  if (type === 'bomb') return 0;
  if (type === 'kill') return 1;
  if (type === 'grenade') return 2;
  return 3;
}
