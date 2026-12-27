import type { ReplayViewState, WorkspaceReplayRound } from '@cs2dak/presentation';
import {
  ReplayPlaybackClock,
  replayEndTick,
  tickToTimeMs,
  timeMsToTick,
} from '@cs2-toolkit/replay';
import type { ReplaySampler, ReplaySampleOptions } from '@cs2-toolkit/radar';
import type { RadarRenderSource } from '@cs2-toolkit/radar/react';
import { useLayoutEffect, useMemo, useRef } from 'react';

export type ReplayClockSampleOptions = Pick<
  ReplaySampleOptions,
  'showGrenades' | 'grenadeTrailMode'
>;

export function sampleOptionsEqual(
  a: ReplayClockSampleOptions | undefined,
  b: ReplayClockSampleOptions | undefined,
): boolean {
  return a?.showGrenades === b?.showGrenades && a?.grenadeTrailMode === b?.grenadeTrailMode;
}

export function useReplayPlaybackClock(
  round: WorkspaceReplayRound | undefined,
  tickrate: number,
  sampler: Pick<ReplaySampler, 'sample'> | null,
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
    // The controlled UI only receives throttled ticks. Pause at the displayed instant.
    currentTick() {
      return Math.round(timeMsToTick(clock.timeMs, round?.startTick ?? 0, tickrate));
    },
    seek(tick: number) {
      clock.seek(tick, performance.now());
      notify();
    },
  };
}
