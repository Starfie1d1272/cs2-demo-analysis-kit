import { getMapDefinition } from '@cs2dak/maps/calibration';
import { normalizeReplayViewState, workspaceReplaySchema } from '@cs2dak/presentation';
import { ReplaySampler } from '@cs2-toolkit/radar';
import { describe, expect, it } from 'vitest';
import { buildRadarReplayTimeline, tickToTimeMs, timeMsToTick } from './timeline-adapter';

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
  rounds: [{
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
    players: [{
      steamId64: 'player',
      name: 'Player',
      teamKey: 'teamA',
      side: 'ct',
      frames: [
        frame,
        { ...frame, tick: 648, x: frame.x + 10 },
        { ...frame, tick: 656, hp: 0, alive: false },
      ],
    }],
  }],
};
const playerNumbers = { player: '1' };

describe('buildRadarReplayTimeline', () => {
  it('keeps real frames only and samples identically after playback and seek', () => {
    const replay = workspaceReplaySchema.parse(oldReplay);
    const round = replay.rounds[0];
    delete round.players[0].frames[0];
    const timeline = buildRadarReplayTimeline({ replay, round, map, playerNumbers, activeLayer: 'lower' });
    expect(timeline.samples.map((sample) => sample.sourceTimeMs)).toEqual([0, 125, 250]);
    expect(timeline.samples[0].sampleGapMs).toBe(188);
    expect(timeline.samples[1].payload.players[0].facing?.y).toBe(-1);

    const sampler = new ReplaySampler(timeline);
    expect(sampler.sample(0).players).toEqual([]);
    expect(sampler.sample(124).players).toEqual([]);
    const seeked = new ReplaySampler(timeline).sample(188);
    expect(sampler.sample(188)).toEqual(seeked);
    expect(seeked.activeLayer).toBe('lower');
    expect(seeked.players[0].lifeState).toBe('alive');
    expect(sampler.sample(900).players[0].lifeState).toBe('dead');
    expect(sampler.sample(900).sourceTimeMs).toBe(250);
  });

  it('preserves concurrent projectiles, inferno points and explicit event ticks', () => {
    const roundWithEvents = {
      ...oldReplay.rounds[0],
      players: [{ ...oldReplay.rounds[0].players[0], playerIndex: 7 }],
      grenades: [
        { ...molotov, throwerIndex: 7, grenadeId: 'fire', firePoints: [position] },
        { ...molotov, grenade: 'flashbang', effectTick: 647 },
      ],
      projectiles: [0, 1].map((offset) => ({
        grenade: 'smoke',
        startTick: 640,
        x: [position.x + offset, position.x + 10 + offset],
        y: [position.y, position.y],
        z: [0, 0],
      })),
      shots: [{ tick: 646, playerSteamId64: 'player', weapon: 'ak47' }],
      damages: [{ tick: 649, victimSteamId64: 'player', attackerSteamId64: null, healthDamage: 25 }],
    };
    const replay = workspaceReplaySchema.parse({ ...oldReplay, matchId: 'match', rounds: [roundWithEvents] });
    const round = replay.rounds[0];
    const timeline = buildRadarReplayTimeline({ replay, round, map, playerNumbers });
    const [first, second, inferno] = timeline.samples[1].payload.grenades;
    expect(first.sourceEntityId).not.toBe(second.sourceEntityId);
    expect(inferno).toMatchObject({
      kind: 'inferno',
      ownerSourceId: 'player',
      flames: [{ sourceFlameId: 'fx:3:fire:648:molotov:f0', position: { z: 0 } }],
    });
    expect(timeline.events).toMatchObject([
      { type: 'shot', atMs: 93.75, boundary: 'match:r3', sourcePlayerId: 'player', weapon: 'ak47' },
      { type: 'grenade-detonate', atMs: 109.375, kind: 'flashbang' },
      { type: 'damage', atMs: 140.625, sourcePlayerId: 'player', amount: 25 },
    ]);
    const sampler = new ReplaySampler(timeline);
    expect(sampler.sample(90).players[0].shootingAlpha).toBe(0);
    expect(sampler.sample(150).players[0]).toMatchObject({ shootingAlpha: 1 });
    expect(sampler.sample(150).players[0].damageAlpha).toBeGreaterThan(0);

    const hidden = buildRadarReplayTimeline({ replay, round, map, playerNumbers, layers: { grenades: false } });
    expect(hidden.samples.every((sample) => sample.payload.grenades.length === 0)).toBe(true);
    expect(hidden.events?.map((event) => event.type)).toEqual(['shot', 'damage']);
  });

  it('defaults legacy fields and keeps a seek between real sample ticks', () => {
    const replay = workspaceReplaySchema.parse(oldReplay);
    const round = replay.rounds[0];
    expect(replay.matchId).toBeUndefined();
    expect(round.shots).toEqual([]);
    expect(round.damages).toEqual([]);
    expect(round.grenades[0]).toMatchObject({ grenadeId: null, throwerIndex: null, firePoints: [] });
    const state = normalizeReplayViewState(replay, map, null);
    expect(state?.tick).toBe(643);
    expect(normalizeReplayViewState(replay, map, { ...state!, tick: 650 })?.tick).toBe(650);
    expect(normalizeReplayViewState(replay, map, { ...state!, tick: 750 })?.tick).toBe(701);
    expect(timeMsToTick(tickToTimeMs(650, 640, 64), 640, 64)).toBe(650);
  });
});
