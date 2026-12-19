import { describe, expect, it } from 'vitest';
import {
  STANDARD_BOMB_SECONDS,
  STANDARD_ROUND_SECONDS,
  formatClockSeconds,
  remainingRoundSeconds,
} from './round-clock.js';

describe('round-clock', () => {
  it('exposes standard competitive durations', () => {
    expect(STANDARD_ROUND_SECONDS).toBe(115);
    expect(STANDARD_BOMB_SECONDS).toBe(40);
  });

  it('formats countdown seconds without 1:60 carry bugs', () => {
    expect(formatClockSeconds(119.6)).toBe('2:00');
    expect(formatClockSeconds(115)).toBe('1:55');
    expect(formatClockSeconds(0.1)).toBe('0:01');
    expect(formatClockSeconds(-3)).toBe('0:00');
  });

  it('computes remaining seconds using explicit duration and safe tickrate', () => {
    expect(remainingRoundSeconds(1000 + 15 * 64, 1000, 64)).toBe(100);
    expect(remainingRoundSeconds(1000 + 15 * 64, 1000, 64, 90)).toBe(75);
    expect(remainingRoundSeconds(1000 + 200 * 64, 1000, 64)).toBe(0);
    expect(remainingRoundSeconds(1000 + 15 * 64, 1000, 0)).toBe(100);
  });
});
