// One Worker per archive. Transfer the ArrayBuffer once and terminate on source change.
import { loadReplaySourceFromZip } from '@cs2dak/demo-io';
import { createReplaySource } from '@cs2dak/core';
import { getLatestSnapshot, getMap, resolveSnapshot } from '@cs2-toolkit/game-data';
import { createReplaySampler, replayEndTick, tickToTimeMs } from '@cs2-toolkit/replay';
import { damageHeatmapPoints } from '@cs2-toolkit/replay/heatmap';

type Request =
  | { id: number; type: 'open'; bytes: ArrayBuffer; allowReferenceMap?: boolean }
  | { id: number; type: 'round'; roundNumber: number }
  | { id: number; type: 'seek'; roundNumber: number; tick: number };

async function open(bytes: ArrayBuffer, allowReferenceMap = false) {
  const input = await loadReplaySourceFromZip(bytes);
  const source = createReplaySource(input);
  if (!source) throw new Error('No usable replay');
  // Only source Steam build IDs can verify historical geometry. A current reference map is opt-in.
  const build = input.manifest.demo.gameBuild;
  const history = resolveSnapshot({
    mode: 'historical',
    gameBuild: build == null ? undefined : String(build),
  });
  const snapshot = history.snapshot ?? (allowReferenceMap ? getLatestSnapshot() : null);
  const map = snapshot && getMap(snapshot, source.mapName);
  const { sourceId, tickrate, roundNumbers } = source;
  let active:
    | {
        roundNumber: number;
        startTick: number;
        endTick: number;
        sampler: ReturnType<typeof createReplaySampler> | null;
      }
    | undefined;
  return {
    metadata: {
      sourceId,
      tickrate,
      roundNumbers,
      schema: input.manifest.schemaVersion,
      revision: map ? snapshot?.manifest.revision : null,
      geometry: !map ? 'unavailable' : history.status === 'exact' ? 'verified' : 'reference',
    },
    select(roundNumber: number) {
      active = undefined;
      const round = source.round(roundNumber);
      const sampler = map ? createReplaySampler({ sourceId, tickrate, map, round }) : null;
      const { startTick, frameCount, freezeEndTick } = round;
      const endTick = replayEndTick(round);
      active = {
        roundNumber,
        startTick,
        endTick,
        sampler,
      };
      return {
        roundNumber,
        startTick,
        endTick,
        freezeEndTick,
        frameCount,
        victims: damageHeatmapPoints(round, 'victim'),
        attackers: damageHeatmapPoints(round, 'attacker'),
      };
    },
    seek(roundNumber: number, tick: number) {
      if (
        !active ||
        roundNumber !== active.roundNumber ||
        !Number.isFinite(tick) ||
        tick < active.startTick ||
        tick > active.endTick
      )
        throw new RangeError('Invalid cursor');
      if (!active.sampler) return { unavailable: 'map-calibration' };
      return active.sampler.sample(tickToTimeMs(tick, active.startTick, tickrate));
    },
  };
}

let session: ReturnType<typeof open> | undefined;
self.onmessage = async ({ data }: MessageEvent<Request>) => {
  const { id } = data;
  try {
    if (data.type === 'open') {
      if (session) throw new Error('Already opened');
      session = open(data.bytes, data.allowReferenceMap === true);
      postMessage({ id, result: (await session).metadata });
      return;
    }
    if (!session) throw new Error('Open the archive first');
    const replay = await session;
    const result =
      data.type === 'round'
        ? replay.select(data.roundNumber)
        : replay.seek(data.roundNumber, data.tick);
    postMessage({ id, result });
  } catch {
    postMessage({ id, error: 'Replay request failed' });
  }
};
