import { describe, expect, it } from 'vitest';
import { ReplayPlaybackClock } from '@cs2-toolkit/replay';
import { sampleOptionsEqual } from './replay-playback-clock';

describe('ReplayPlaybackClock', () => {
  it.each([0.5, 1, 2, 4] as const)('advances at %sx and throttles tick updates', (speed) => {
    const clock = new ReplayPlaybackClock(640, 3000, 64);
    clock.sync({ tick: 640, playing: true, speed }, 10);

    expect(clock.advance(60)).toBeNull();
    expect(clock.timeMs).toBe(50 * speed);
    expect(clock.advance(110)).toEqual({
      tick: 640 + Math.round(6.4 * speed),
      playing: true,
    });
    expect(clock.timeMs).toBe(100 * speed);
  });

  it('keeps continuous time when the parent echoes its tick, then honors an external seek', () => {
    const clock = new ReplayPlaybackClock(640, 1000, 64);
    const state = { tick: 640, playing: true, speed: 1 } as const;
    clock.sync(state, 0);
    const emitted = clock.advance(101)!;
    clock.sync({ ...state, ...emitted }, 102);
    expect(clock.timeMs).toBe(101);

    clock.sync({ ...state, tick: 672 }, 112);
    expect(clock.timeMs).toBe(500);
    expect(clock.advance(137)).toBeNull();
    expect(clock.timeMs).toBe(525);
  });

  it('freezes on pause and clamps to the exact target when playback ends', () => {
    const clock = new ReplayPlaybackClock(640, 1000, 64);
    const state = { tick: 640, playing: true, speed: 1 } as const;
    clock.sync(state, 0);
    clock.advance(40);
    clock.sync({ ...state, playing: false }, 40);

    expect(clock.advance(900)).toBeNull();
    expect(clock.timeMs).toBe(40);

    clock.sync({ ...state, speed: 4 }, 900);
    expect(clock.advance(1150)).toEqual({ tick: 704, playing: false });
    expect(clock.timeMs).toBe(1000);
    expect(clock.advance(1200)).toBeNull();
  });

  it('detects presentation sample option changes while paused', () => {
    expect(
      sampleOptionsEqual(
        { showGrenades: true, grenadeTrailMode: 'full-history' },
        { showGrenades: true, grenadeTrailMode: 'full-history' },
      ),
    ).toBe(true);
    expect(
      sampleOptionsEqual(
        { showGrenades: true, grenadeTrailMode: 'full-history' },
        { showGrenades: false, grenadeTrailMode: 'full-history' },
      ),
    ).toBe(false);
    expect(
      sampleOptionsEqual(
        { showGrenades: true, grenadeTrailMode: 'full-history' },
        { showGrenades: true, grenadeTrailMode: 'short' },
      ),
    ).toBe(false);
  });
});
