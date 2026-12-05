import { describe, expect, it } from 'vitest';
import type { DemoPackage, DuelWindow, PackageKill } from '@cs2dak/contract';
import { victimFrameInDuelWindow, victimReplayFrame } from './duels.js';

function duelWindow(): DuelWindow {
  return {
    roundNumber: 1,
    startTick: 1,
    tickStep: 1,
    frameCount: 1,
    anchors: [{ kind: 'kill', tick: 1, attackerIndex: 0, victimIndex: 1 }],
    players: [
      {
        playerIndex: 1,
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
}

describe('duels victim frame coordinate decoding', () => {
  it('multiplies duel-window stored coordinates by coordScale', () => {
    const pkg = {
      duels: {
        meta: { coordScale: 2, angleScale: 10, sampleRate: 8 },
        windows: [duelWindow()],
      },
    } as unknown as DemoPackage;
    const kill = { roundNumber: 1, tick: 1, victimIndex: 1 } as unknown as PackageKill;

    const frame = victimFrameInDuelWindow(pkg, kill)!;
    expect(frame.position).toEqual({ x: 200, y: 200, z: 200 });
    expect(frame.yaw).toBe(10);
  });

  it('multiplies replay fallback coordinates by coordScale', () => {
    const pkg = {
      duels: { meta: { coordScale: 2, angleScale: 10, sampleRate: 8 }, windows: [] },
      replay: {
        meta: { coordScale: 2, angleScale: 10, sampleRate: 8 },
        rounds: [
          {
            roundNumber: 1,
            startTick: 1,
            tickStep: 1,
            frameCount: 1,
            players: [
              {
                playerIndex: 1,
                x: [100],
                y: [100],
                z: [100],
                yaw: [100],
                pitch: [100],
              },
            ],
          },
        ],
      },
    } as unknown as DemoPackage;
    const kill = { roundNumber: 1, tick: 1, victimIndex: 1 } as unknown as PackageKill;

    const frame = victimReplayFrame(pkg, kill)!;
    expect(frame.position).toEqual({ x: 200, y: 200, z: 200 });
    expect(frame.yaw).toBe(10);
  });
});
