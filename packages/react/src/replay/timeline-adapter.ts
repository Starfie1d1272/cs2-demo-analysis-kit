import { getMapDefinition } from '@cs2dak/maps/calibration';
import type { MapView, WorkspaceReplay, WorkspaceReplayRound } from '@cs2dak/presentation';
import {
  createRadarMapInfo,
  type RadarBomb,
  type RadarMapInfo,
  type RadarPoint,
  type RadarReplayEvent,
  type RadarReplaySample,
  type RadarReplayTimeline,
  type RadarUtility,
} from '@cs2-toolkit/radar';
import { classifyMapLayer, worldToNormalized } from '@cs2-toolkit/game-data';

export const DAK_TEAM_COLORS = {
  teamA: '#ff7a21',
  teamB: '#49b6ff',
} as const;

export function tickToTimeMs(tick: number, startTick: number, tickrate: number): number {
  return ((tick - startTick) / tickrate) * 1000;
}

export function timeMsToTick(timeMs: number, startTick: number, tickrate: number): number {
  return startTick + (timeMs / 1000) * tickrate;
}

export function replayTickrate(tickrate: WorkspaceReplay['tickrate']): number {
  return tickrate && tickrate > 0 ? tickrate : 64;
}

export function selectActiveGroundDefusers(
  round: Pick<WorkspaceReplayRound, 'groundDefusers'>,
  currentTick: number,
) {
  return (round.groundDefusers ?? []).filter(
    (gd) => currentTick >= gd.startTick && currentTick < gd.endTick,
  );
}

const EFFECT_SECONDS = { smoke: 20, molotov: 7, incendiary: 5.5, decoy: 15 };

interface TimelineInput {
  replay: WorkspaceReplay;
  round: WorkspaceReplayRound;
  map: Pick<MapView, 'name' | 'assetRevision'>;
  mapInfo?: RadarMapInfo;
  playerNumbers: Readonly<Record<string, string>>;
}

export function buildRadarReplayTimeline({
  replay,
  round,
  map,
  mapInfo: explicitMapInfo,
  playerNumbers,
}: TimelineInput): RadarReplayTimeline {
  const mapDef = getMapDefinition(map.name, { revision: map.assetRevision });
  if (!mapDef) return { mapId: map.name, samples: [] };

  const mapInfo = explicitMapInfo ?? createRadarMapInfo(mapDef);
  const tickrate = replayTickrate(replay.tickrate);
  const boundary = `${replay.matchId ?? map.name}:r${round.roundNumber}`;
  const sampleGapMs = Math.ceil((round.tickStep / tickrate) * 1000 * 1.5);
  const atMs = (tick: number) => tickToTimeMs(tick, round.startTick, tickrate);
  const point = (x: number, y: number, z: number): RadarPoint => {
    const normalized = worldToNormalized({ x, y }, mapInfo.calibration);
    return {
      ...normalized,
      z,
      layer: classifyMapLayer(z, mapDef.calibration),
      outOfBounds: normalized.x < 0 || normalized.x > 1 || normalized.y < 0 || normalized.y > 1,
    };
  };
  const steamIdByIndex = new Map(
    round.players
      .filter((player) => player.playerIndex != null)
      .map((player) => [player.playerIndex!, player.steamId64]),
  );
  const teamColorByIndex = new Map(
    round.players
      .filter((player) => player.playerIndex != null)
      .map((player) => [player.playerIndex!, DAK_TEAM_COLORS[player.teamKey]]),
  );

  const events: RadarReplayEvent[] = [
    ...(round.shots ?? []).map((shot): RadarReplayEvent => ({
      type: 'shot',
      sourcePlayerId: shot.playerSteamId64,
      weapon: shot.weapon,
      atMs: atMs(shot.tick),
      boundary,
    })),
    ...(round.damages ?? []).map((damage): RadarReplayEvent => ({
      type: 'damage',
      sourcePlayerId: damage.victimSteamId64,
      attackerSourceId: damage.attackerSteamId64,
      amount: damage.healthDamage,
      atMs: atMs(damage.tick),
      boundary,
    })),
  ];

  const effects: { startTick: number; endTick: number; utility: RadarUtility }[] = [];
  round.grenades.forEach((row, index) => {
    const position = point(row.effectX, row.effectY, row.effectZ ?? 0);
    if (row.grenade === 'hegrenade' || row.grenade === 'flashbang') {
      events.push({
        type: 'grenade-detonate',
        sourceEntityId: `det:${round.roundNumber}:${index}:${row.effectTick}`,
        kind: row.grenade,
        position,
        atMs: atMs(row.effectTick),
        boundary,
      });
      return;
    }
    const sourceEntityId = `fx:${round.roundNumber}:${row.grenadeId ?? index}:${row.effectTick}:${row.grenade}`;
    const kind =
      row.grenade === 'molotov' || row.grenade === 'incendiary' ? 'inferno' : row.grenade;
    const endTick =
      row.destroyTick != null && row.destroyTick > row.effectTick
        ? row.destroyTick
        : row.effectTick + EFFECT_SECONDS[row.grenade] * tickrate;
    const effectDurationSeconds = (endTick - row.effectTick) / tickrate;
    const ownerSourceId =
      row.throwerIndex == null ? null : (steamIdByIndex.get(row.throwerIndex) ?? null);
    const color =
      row.throwerIndex == null ? null : (teamColorByIndex.get(row.throwerIndex) ?? null);
    effects.push({
      startTick: row.effectTick,
      endTick,
      utility: {
        sourceEntityId,
        kind,
        phase: 'effect',
        ownerSourceId,
        color,
        position,
        lifetimeSeconds: null,
        effectTimeSeconds: null,
        effectDurationSeconds,
        flames:
          kind === 'inferno'
            ? (row.firePoints ?? []).map(({ x, y, z }, flameIdx) => ({
                sourceFlameId: `${sourceEntityId}:f${flameIdx}`,
                position: point(x, y, z),
              }))
            : [],
      },
    });
  });
  events.sort((a, b) => a.atMs - b.atMs);

  const samples: RadarReplaySample[] = Array.from({ length: round.frameCount }, (_, index) => {
    const tick = round.startTick + index * round.tickStep;
    let bomb: RadarBomb | null = null;
    const players: RadarReplaySample['payload']['players'] = round.players.flatMap((player) => {
      const frame = player.frames[index];
      if (!frame) return [];
      const position = point(frame.x, frame.y, frame.z);
      if (!bomb && frame.alive && frame.hasBomb) {
        bomb = { state: 'carried', sourcePlayerId: player.steamId64, position };
      }
      const rad = (frame.yaw * Math.PI) / 180;
      return [
        {
          sourcePlayerId: player.steamId64,
          side: player.side === 'ct' ? 'CT' : 'T',
          lifeState: frame.alive ? 'alive' : 'dead',
          position,
          facing: { x: Math.cos(rad), y: -Math.sin(rad) },
          label: playerNumbers[player.steamId64] ?? '',
          color: DAK_TEAM_COLORS[player.teamKey],
          hasDefuseKit: frame.hasDefuseKit,
          health: frame.hp,
          flashed: frame.flashed,
          flashRemainingSeconds: frame.flashRemainingSeconds,
        },
      ];
    });
    const plant = round.bomb;
    if (plant && tick >= plant.plantTick) {
      const state =
        plant.defuseTick != null && tick >= plant.defuseTick
          ? 'defused'
          : plant.explodeTick != null && tick >= plant.explodeTick
            ? 'exploded'
            : 'planted';
      const stateSinceTick =
        state === 'defused'
          ? plant.defuseTick!
          : state === 'exploded'
            ? plant.explodeTick!
            : plant.plantTick;
      bomb = {
        state,
        stateSinceMs: atMs(stateSinceTick),
        position: point(plant.x, plant.y, plant.z ?? 0),
      };
    } else if (!bomb) {
      const drop = round.groundBombs?.find((row) => tick >= row.startTick && tick < row.endTick);
      if (drop) {
        bomb = {
          state: 'dropped',
          stateSinceMs: atMs(drop.startTick),
          position: point(drop.x, drop.y, drop.z ?? 0),
        };
      }
    }

    const grenades: RadarUtility[] = [];
    round.projectiles.forEach((projectile, projIndex) => {
      const frame = Math.floor((tick - projectile.startTick) / round.tickStep);
      const x = projectile.x[frame];
      const y = projectile.y[frame];
      if (x == null || y == null) return;
      const throwerIndex = projectile.throwerIndex ?? null;
      grenades.push({
        sourceEntityId: `proj:${round.roundNumber}:${projIndex}:${projectile.startTick}:${projectile.grenade}`,
        kind: projectile.grenade === 'incendiary' ? 'incgrenade' : projectile.grenade,
        phase: 'projectile',
        ownerSourceId: throwerIndex == null ? null : (steamIdByIndex.get(throwerIndex) ?? null),
        color: throwerIndex == null ? null : (teamColorByIndex.get(throwerIndex) ?? null),
        position: point(x, y, projectile.z?.[frame] ?? 0),
        lifetimeSeconds: (tick - projectile.startTick) / tickrate,
        effectTimeSeconds: null,
        flames: [],
      });
    });
    for (const effect of effects) {
      if (tick >= effect.startTick && tick <= effect.endTick) {
        grenades.push({
          ...effect.utility,
          effectTimeSeconds: (tick - effect.startTick) / tickrate,
        });
      }
    }
    return {
      boundary,
      sequence: index,
      sourceTimeMs: atMs(tick),
      activeLayer: mapInfo.layers[0] ?? null,
      sampleGapMs,
      payload: { players, bomb, grenades },
    };
  });
  return { mapId: mapDef.id, mapInfo, samples, events };
}
