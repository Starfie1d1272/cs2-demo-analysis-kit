import { describe, expect, it } from 'vitest';
import type { DemoPackage, PackageKill } from '@cs2dak/contract';
import { victimFrameInDuelWindow, victimReplayFrame } from './duels.js';

const kill = {
  roundNumber: 1,
  tick: 17,
  victimIndex: 1,
  victimPosition: { x: 301, y: 302, z: 303 },
} as PackageKill;

function packageWithTracks(x: number[], y: number[], z: number[]): DemoPackage {
  const meta = { coordScale: 2, angleScale: 10, sampleRate: 8 };
  const track = { playerIndex: 1, x, y, z, yaw: [100, 5, -5], pitch: [0, 0, 0], hp: [100, 100, 0], flash: [0, 0, 0] };
  const window = {
    roundNumber: 1,
    startTick: 1,
    tickStep: 8,
    frameCount: 3,
    players: [track],
  };
  return {
    duels: { meta, windows: [{ ...window, anchors: [{ tick: kill.tick }] }] },
    replay: { meta, rounds: [window] },
  } as unknown as DemoPackage;
}

describe('victim frame coordinates and movement', () => {
  it.each([
    { delta: 6, moving: false },
    { delta: 8, moving: true },
  ])('agrees on movement for a stored delta of $delta at 8 Hz', ({ delta, moving }) => {
    const pkg = packageWithTracks([100, -delta, delta], [100, 0, 0], [100, 0, 0]);
    const expected = { position: { x: 200, y: 200, z: 200 }, yaw: 10, moving };
    expect(victimFrameInDuelWindow(pkg, kill)).toEqual(expected);
    expect(victimReplayFrame(pkg, kill)).toEqual(expected);
  });

  it('uses the kill world position for missing coordinates in either stream', () => {
    const pkg = packageWithTracks([], [], []);
    expect(victimFrameInDuelWindow(pkg, kill)?.position).toEqual(kill.victimPosition);
    expect(victimReplayFrame(pkg, kill)?.position).toEqual(kill.victimPosition);
  });
});
