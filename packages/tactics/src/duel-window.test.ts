import { describe, expect, it } from 'vitest';
import type { DemoPackage, DuelWindow } from '@cs2dak/contract';
import { decodeDuelWindow } from './duel-window.js';

describe('duel-window coordinate decoding', () => {
  it('multiplies stored integer coordinates by coordScale', () => {
    const pkg = {
      duels: { meta: { coordScale: 2, angleScale: 10 } },
    } as unknown as DemoPackage;
    const window = {
      roundNumber: 1,
      startTick: 1,
      tickStep: 1,
      frameCount: 1,
      anchors: [{ kind: 'kill', tick: 1, attackerIndex: 0, victimIndex: 7 }],
      players: [
        {
          playerIndex: 7,
          x: [100],
          y: [100],
          z: [100],
          yaw: [100],
          pitch: [100],
          hp: [100],
          flash: [0],
        },
      ],
    } as unknown as DuelWindow;

    const track = decodeDuelWindow(pkg, window).tracks.get(7)!;
    expect(track.x).toEqual([200]);
    expect(track.y).toEqual([200]);
    expect(track.z).toEqual([200]);
    // Angles keep dividing by angleScale.
    expect(track.yaw).toEqual([10]);
    expect(track.pitch).toEqual([10]);
  });
});
