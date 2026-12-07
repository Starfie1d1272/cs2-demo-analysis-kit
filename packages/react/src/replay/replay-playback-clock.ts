import type { ReplayViewState, WorkspaceReplayRound } from '@cs2dak/presentation';
import { replayEndTick } from '@cs2dak/presentation/replay-clock';
import type { ReplaySampleOptions, ReplaySampler } from '@cs2-toolkit/radar';
import type { RadarRenderSource } from '@cs2-toolkit/radar/react';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { tickToTimeMs, timeMsToTick } from './timeline-adapter';

type PlaybackState = Pick<ReplayViewState, 'tick' | 'playing' | 'speed'>;

export type ReplayClockSampleOptions = Omit<ReplaySampleOptions, 'reducedMotion'>;

export class ReplayPlaybackClock {
  timeMs = 0;
  private previousFrameMs = 0;
  private lastUiSyncMs = 0;
  private lastEmittedTick: number | null = null;
  private state: PlaybackState | null = null;

  constructor(
    private readonly startTick: number,
    private readonly endTimeMs: number,
    private readonly tickrate: number,
  ) {}

  sync(state: PlaybackState, now: number): void {
    if (!this.state || (state.tick !== this.state.tick && state.tick !== this.lastEmittedTick)) {
      this.seek(state.tick, now);
    } else if (state.playing !== this.state.playing || state.speed !== this.state.speed) {
      this.previousFrameMs = now;
      if (state.playing !== this.state.playing) this.lastUiSyncMs = now;
    }
    this.state = state;
  }

  seek(tick: number, now: number): void {
    this.timeMs = Math.max(
      0,
      Math.min(this.endTimeMs, tickToTimeMs(tick, this.startTick, this.tickrate)),
    );
    this.previousFrameMs = now;
    this.lastUiSyncMs = now;
    this.lastEmittedTick = null;
  }

  advance(now: number): Pick<PlaybackState, 'tick' | 'playing'> | null {
    if (!this.state?.playing) return null;
    const deltaMs = Math.max(0, now - this.previousFrameMs);
    this.previousFrameMs = now;
    this.timeMs = Math.min(this.endTimeMs, this.timeMs + deltaMs * this.state.speed);
    const playing = this.timeMs < this.endTimeMs;
    if (playing && now - this.lastUiSyncMs < 100) return null;

    this.lastUiSyncMs = now;
    const tick = Math.round(timeMsToTick(this.timeMs, this.startTick, this.tickrate));
    this.lastEmittedTick = tick;
    if (!playing) this.state = { ...this.state, playing: false };
    return { tick, playing };
  }
}

function sampleOptionsEqual(
  a: ReplayClockSampleOptions | undefined,
  b: ReplayClockSampleOptions | undefined,
): boolean {
  return (
    a?.showGrenades === b?.showGrenades &&
    a?.grenadeTrailMode === b?.grenadeTrailMode &&
    a?.activeLayerOverride === b?.activeLayerOverride
  );
}

export function useReplayPlaybackClock(
  round: WorkspaceReplayRound | undefined,
  tickrate: number,
  sampler: ReplaySampler | null,
  state: ReplayViewState | null,
  onStateChange: (state: ReplayViewState) => void,
  sampleOptions?: ReplayClockSampleOptions,
) {
  const clock = useMemo(() => {
    const startTick = round?.startTick ?? 0;
    const endTimeMs = round ? tickToTimeMs(replayEndTick(round), startTick, tickrate) : 0;
    return new ReplayPlaybackClock(startTick, endTimeMs, tickrate);
  }, [round, tickrate]);

  const inputs = useRef({ clock, sampler, state, onStateChange, sampleOptions });
  const listeners = useMemo(() => new Set<() => void>(), []);
  const notify = () => listeners.forEach((listener) => listener());
  const renderSource = useMemo<RadarRenderSource>(
    () => ({
      getState: (_now, options) => {
        const { clock, sampler, sampleOptions: currentSampleOptions } = inputs.current;
        return (
          sampler?.sample(clock.timeMs, {
            ...currentSampleOptions,
            ...options,
          }) ?? null
        );
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }),
    [listeners],
  );

  useLayoutEffect(() => {
    const previous = inputs.current;
    inputs.current = { clock, sampler, state, onStateChange, sampleOptions };
    if (state) clock.sync(state, performance.now());
    if (
      previous.clock !== clock ||
      previous.sampler !== sampler ||
      previous.state?.tick !== state?.tick ||
      !sampleOptionsEqual(previous.sampleOptions, sampleOptions)
    )
      notify();
  });

  const playing = state?.playing ?? false;
  useLayoutEffect(() => {
    if (!playing) return;
    let requestId = requestAnimationFrame(advance);
    function advance() {
      const next = clock.advance(performance.now());
      const current = inputs.current;
      if (next?.playing !== false) requestId = requestAnimationFrame(advance);
      notify();
      if (next && current.state) current.onStateChange({ ...current.state, ...next });
    }
    return () => cancelAnimationFrame(requestId);
  }, [clock, playing, listeners]);

  return {
    renderSource,
    seek(tick: number) {
      clock.seek(tick, performance.now());
      notify();
    },
  };
}
