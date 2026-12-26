import { describe, expect, it } from 'vitest';
import type { DemoPackage } from '@cs2dak/contract';
import { flattenShots } from './mechanics.js';

describe('mechanics shot coordinate decoding', () => {
  it('multiplies stored integer coordinates by coordScale', () => {
    const pkg = {
      players: [{ steamId64: '76561198000000001', name: 'A', teamKey: 'teamA' }],
      shots: {
        meta: { coordScale: 2, angleScale: 10 },
        weaponDict: ['ak47'],
        tracks: [
          {
            roundNumber: 1,
            playerIndex: 0,
            tick: [100],
            weapon: [0],
            x: [100],
            y: [100],
            z: [100],
            vx: [0],
            vy: [0],
            vz: [0],
            yaw: [100],
            pitch: [100],
          },
        ],
      },
    } as unknown as DemoPackage;

    const [shot] = flattenShots(pkg);
    expect(shot!.x).toBe(200);
    expect(shot!.y).toBe(200);
    expect(shot!.z).toBe(200);
    expect(shot!.yaw).toBe(10);
  });
});
