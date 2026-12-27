import { getMapDefinition } from '@cs2dak/maps/calibration';
import { normalizeReplayViewState, workspaceReplaySchema } from '@cs2dak/presentation';
import {
  createRadarMapInfo,
  createUrlRadarAssetBinding,
  ReplaySampler,
} from '@cs2-toolkit/radar';
import { describe, expect, it } from 'vitest';
import {
  buildRadarReplayTimeline,
  selectActiveGroundDefusers,
  tickToTimeMs,
  timeMsToTick,
} from '@cs2-toolkit/replay';

const DAK_TEAM_COLORS = { teamA: '#ff7a21', teamB: '#49b6ff' };

const map = {
  name: 'de_nuke',
  calibrated: true,
  radarImageUrl: '/nuke.png',
  lowerRadarImageUrl: '/nuke-lower.png',
};
const { posX, posY } = getMapDefinition(map.name)!.calibration;
const position = { x: posX + 500, y: posY - 500, z: 0 };
const frame = {
  ...position,
  tick: 640,
  yaw: 90,
  hp: 100,
  weapon: null,
  alive: true,
  flashed: false,
  flashRemainingSeconds: 0,
  hasBomb: false,
  hasDefuseKit: false,
};
const molotov = {
  grenade: 'molotov',
  throwTick: 640,
  effectTick: 648,
  destroyTick: null,
  throwX: position.x,
  throwY: position.y,
  effectX: position.x,
  effectY: position.y,
};
const oldReplay = {
  available: true,
  sampleRate: 8,
  tickrate: 64,
  capabilities: { hasDefuseKit: false },
  rounds: [
    {
      roundNumber: 3,
      startTick: 640,
      freezeEndTick: 643,
      tickStep: 8,
      frameCount: 3,
      targetEndTick: 701,
      bomb: null,
      kills: [],
      grenades: [molotov],
      projectiles: [],
      players: [
        {
          steamId64: 'player',
          name: 'Player',
          teamKey: 'teamA',
          side: 'ct',
          frames: [
            frame,
            {
              ...frame,
              tick: 648,
              x: frame.x + 10,
              hasDefuseKit: true,
              flashed: true,
              flashRemainingSeconds: 1.5,
            },
            { ...frame, tick: 656, hp: 0, alive: false },
          ],
        },
      ],
    },
  ],
};
const presentation = {
  map: getMapDefinition(map.name)!,
  teamColors: DAK_TEAM_COLORS,
  playerNumbers: { player: '1' },
  tickrate: 64,
  sourceId: 'match',
};

describe('buildRadarReplayTimeline', () => {
  it('keeps real frames only, passes DAK team color/kit/flash fields, and samples identically after playback and seek', () => {
    const replay = workspaceReplaySchema.parse(oldReplay);
    const round = replay.rounds[0];
    delete round.players[0].frames[0];
    const timeline = buildRadarReplayTimeline({
      ...presentation,
      round,
    });
    expect(timeline.samples.map((sample) => sample.sourceTimeMs)).toEqual([0, 125, 250]);
    expect(timeline.samples[0].sampleGapMs).toBe(188);
    const sampledPlayer = timeline.samples[1].payload.players[0];
    expect(sampledPlayer.facing?.y).toBe(-1);
    expect(sampledPlayer.color).toBe(DAK_TEAM_COLORS.teamA);
    expect(sampledPlayer.hasDefuseKit).toBe(true);
    expect(sampledPlayer.flashed).toBe(true);
    expect(sampledPlayer.flashRemainingSeconds).toBe(1.5);
    expect(sampledPlayer.flashAmount).toBeUndefined();

    const sampler = new ReplaySampler(timeline);
    expect(sampler.sample(0).players).toEqual([]);
    expect(sampler.sample(124).players).toEqual([]);
    const seeked = new ReplaySampler(timeline).sample(188);
    expect(sampler.sample(188)).toEqual(seeked);
    expect(seeked.activeLayer).toBe('default');
    expect(seeked.players[0].lifeState).toBe('alive');
    expect(seeked.players[0].color).toBe(DAK_TEAM_COLORS.teamA);
    expect(seeked.players[0].hasDefuseKit).toBe(true);
    expect(seeked.players[0].flashed).toBe(true);
    expect(sampler.sample(900).players[0].lifeState).toBe('dead');
    expect(sampler.sample(900).sourceTimeMs).toBe(250);
  });

  it('preserves projectile throwerIndex/color, single-source effect duration, inferno points, and sample-time showGrenades', () => {
    const roundWithEvents = {
      ...oldReplay.rounds[0],
      players: [{ ...oldReplay.rounds[0].players[0], playerIndex: 7 }],
      grenades: [
        { ...molotov, throwerIndex: 7, grenadeId: 'fire', firePoints: [position] },
        {
          ...molotov,
          grenade: 'smoke',
          throwerIndex: 7,
          grenadeId: 'smoke-early',
          effectTick: 648,
          destroyTick: 648 + 64 * 10, // early disperse after 10s
        },
        {
          ...molotov,
          grenade: 'incendiary',
          throwerIndex: 7,
          grenadeId: 'inc-invalid-destroy',
          effectTick: 648,
          destroyTick: 648, // invalid destroyTick <= effectTick falls back to 5.5s for both endTick & duration
        },
        { ...molotov, grenade: 'flashbang', effectTick: 647 },
      ],
      projectiles: [0, 1].map((offset) => ({
        grenade: 'smoke',
        throwerIndex: offset === 0 ? 7 : null,
        startTick: 640,
        x: [position.x + offset, position.x + 10 + offset],
        y: [position.y, position.y],
        z: [0, 0],
      })),
      shots: [{ tick: 646, playerSteamId64: 'player', weapon: 'ak47' }],
      damages: [{ tick: 649, victimSteamId64: 'player', attackerSteamId64: null, healthDamage: 25 }],
    };
    const replay = workspaceReplaySchema.parse({
      ...oldReplay,
      matchId: 'match',
      rounds: [roundWithEvents],
    });
    const round = replay.rounds[0];
    const timeline = buildRadarReplayTimeline({ ...presentation, round });
    const [first, second, inferno, smoke, incFallback] = timeline.samples[1].payload.grenades;
    expect(first.sourceEntityId).not.toBe(second.sourceEntityId);
    expect(first.ownerSourceId).toBe('player');
    expect(first.color).toBe(DAK_TEAM_COLORS.teamA);
    expect(second.ownerSourceId).toBeNull();
    expect(second.color).toBeNull();
    expect(inferno).toMatchObject({
      kind: 'inferno',
      ownerSourceId: 'player',
      color: DAK_TEAM_COLORS.teamA,
      flames: [{ sourceFlameId: `${inferno.sourceEntityId}:f0`, position: { z: 0 } }],
    });
    expect(smoke).toMatchObject({
      kind: 'smoke',
      effectDurationSeconds: 10,
      color: DAK_TEAM_COLORS.teamA,
    });
    expect(incFallback).toMatchObject({
      kind: 'inferno',
      effectDurationSeconds: 5.5,
    });
    // Still active at tick 656 because endTick also fell back to effectTick + 5.5 * 64
    expect(
      timeline.samples[2].payload.grenades.some((g) => g.sourceEntityId === incFallback.sourceEntityId),
    ).toBe(true);
    const otherSource = buildRadarReplayTimeline({ ...presentation, sourceId: 'other', round });
    expect(otherSource.samples[0].boundary).not.toBe(timeline.samples[0].boundary);
    expect(timeline.events).toMatchObject([
      { type: 'shot', atMs: 93.75, boundary: timeline.samples[0].boundary, sourcePlayerId: 'player', weapon: 'ak47' },
      { type: 'grenade-detonate', atMs: 109.375, kind: 'flashbang' },
      { type: 'damage', atMs: 140.625, sourcePlayerId: 'player', amount: 25 },
    ]);

    const sampler = new ReplaySampler(timeline);
    expect(sampler.sample(90).players[0].shootingAlpha).toBe(0);
    const at150 = sampler.sample(150, { grenadeTrailMode: 'full-history', showGrenades: true });
    expect(at150.players[0]).toMatchObject({ shootingAlpha: 1 });
    expect(at150.players[0].damageAlpha).toBeGreaterThan(0);
    expect(at150.grenades.length).toBeGreaterThan(0);

    // Toggling showGrenades at sample time hides grenades without rebuilding timeline/sampler
    const hidden = sampler.sample(150, { showGrenades: false });
    expect(hidden.grenades).toEqual([]);
    expect(hidden.exits).toEqual([]);
  });

  it('uses half-open [startTick, endTick) for ground C4 and ground defusers without overwriting carried state', () => {
    const roundWithPickups = {
      ...oldReplay.rounds[0],
      groundBombs: [{ startTick: 640, endTick: 648, x: position.x, y: position.y, z: 0 }],
      groundDefusers: [{ startTick: 640, endTick: 648, x: position.x, y: position.y, z: 0 }],
      players: [
        {
          ...oldReplay.rounds[0].players[0],
          frames: [
            { ...frame, tick: 640, hasBomb: false, hasDefuseKit: false },
            { ...frame, tick: 648, hasBomb: true, hasDefuseKit: true },
            { ...frame, tick: 656, hasBomb: true, hasDefuseKit: true },
          ],
        },
      ],
    };
    const replay = workspaceReplaySchema.parse({ ...oldReplay, rounds: [roundWithPickups] });
    const round = replay.rounds[0];
    const timeline = buildRadarReplayTimeline({ ...presentation, round });

    // At drop tick 640: bomb is dropped and ground defuser is active
    expect(timeline.samples[0].payload.bomb?.state).toBe('dropped');
    expect(selectActiveGroundDefusers(round, 640)).toHaveLength(1);

    // At pickup tick 648 (endTick): carried bomb is NOT overwritten by dropped ground bomb,
    // and ground defuser is already cleared
    expect(timeline.samples[1].payload.bomb?.state).toBe('carried');
    expect(timeline.samples[1].payload.bomb?.sourcePlayerId).toBe('player');
    expect(selectActiveGroundDefusers(round, 648)).toHaveLength(0);
  });

  it('deterministically evaluates C4 exploded/exploding stateSinceMs across forward and backward seeks', () => {
    const roundWithBomb = {
      ...oldReplay.rounds[0],
      frameCount: 2,
      bomb: {
        plantTick: 640,
        x: position.x,
        y: position.y,
        z: 0,
        defuseTick: null,
        explodeTick: 648, // 125ms
      },
    };
    const replay = workspaceReplaySchema.parse({ ...oldReplay, rounds: [roundWithBomb] });
    const timeline = buildRadarReplayTimeline({
      ...presentation,
      round: replay.rounds[0],
    });
    const sampler = new ReplaySampler(timeline);

    const planted = sampler.sample(50);
    expect(planted.bomb?.state).toBe('planted');

    const exploding = sampler.sample(500);
    expect(exploding.bomb?.state).toBe('exploded');
    expect(exploding.bomb?.exploding).toBe(true);

    const extinguished = sampler.sample(2500);
    expect(extinguished.bomb?.state).toBe('exploded');
    expect(extinguished.bomb?.exploding).toBe(false);

    // Seeking backward restores exploding state identically
    expect(sampler.sample(500)).toEqual(exploding);
  });

  it('converges dual-floor mapInfo to single-floor when lowerUrl is omitted', () => {
    const mapDef = getMapDefinition('de_nuke')!;
    const binding = createUrlRadarAssetBinding({
      mapInfo: createRadarMapInfo(mapDef),
      defaultUrl: '/nuke.png',
    });
    expect(binding.mapInfo.requiredFloors).toEqual(['default']);
    expect(binding.mapInfo.layers).toEqual(['single']);

    const replay = workspaceReplaySchema.parse(oldReplay);
    const timeline = buildRadarReplayTimeline({
      ...presentation,
      round: replay.rounds[0],
      mapInfo: binding.mapInfo,
    });
    expect(timeline.mapInfo?.requiredFloors).toEqual(['default']);
    expect(timeline.mapInfo?.layers).toEqual(['single']);
  });

  it('defaults legacy fields (including projectile.throwerIndex) and keeps a seek between real sample ticks', () => {
    const replay = workspaceReplaySchema.parse({
      ...oldReplay,
      rounds: [
        {
          ...oldReplay.rounds[0],
          projectiles: [{ grenade: 'smoke', startTick: 640, x: [position.x], y: [position.y] }],
        },
      ],
    });
    const round = replay.rounds[0];
    expect(replay.matchId).toBeUndefined();
    expect(round.shots).toBeUndefined();
    expect(round.damages).toBeUndefined();
    expect(round.grenades[0].firePoints).toBeUndefined();
    expect(round.grenades[0]).toMatchObject({ grenadeId: null, throwerIndex: null });
    expect(round.projectiles[0].throwerIndex).toBeNull();
    const state = normalizeReplayViewState(replay, map, null);
    expect(state?.tick).toBe(643);
    expect(normalizeReplayViewState(replay, map, { ...state!, tick: 650 })?.tick).toBe(650);
    expect(normalizeReplayViewState(replay, map, { ...state!, tick: 750 })?.tick).toBe(701);
    expect(timeMsToTick(tickToTimeMs(650, 640, 64), 640, 64)).toBe(650);
  });

  it('does not fall back to latest calibration when a bound assetRevision is unknown', () => {
    const replay = workspaceReplaySchema.parse(oldReplay);
    const unknownRevisionMap = { ...map, assetRevision: 'unknown-historical-rev' };

    expect(getMapDefinition(map.name, { revision: unknownRevisionMap.assetRevision })).toBeNull();

    const state = normalizeReplayViewState(replay, unknownRevisionMap, {
      roundNumber: 3,
      tick: 643,
      playing: false,
      speed: 1,
      layers: { trace: false, killLines: true, grenades: true },
      level: 'lower',
    });
    expect(state?.level).toBe('upper');
  });
});
