import {
  decodeTrackColumns,
  type DemoPackage,
  type ReplayPlayerTrack,
  type Side,
  type TeamKey,
} from '@cs2dak/contract';
import { calloutNear, type CalloutGrid, type Vec3, type LineupGrenadeLike } from '@cs2dak/maps';

export interface MatchLineupObservations {
  matchId: string;
  mapName: string;
  tickrate: number;
  roundWinners: Array<[roundNumber: number, winnerTeamKey: TeamKey]>;
  grenades: GrenadeObservation[];
}

type GrenadeObservation = Omit<LineupGrenadeLike, 'entryId'>;

function sideOf(pkg: DemoPackage, playerIndex: number, roundNumber: number): Side | null {
  const player = pkg.players[playerIndex];
  const round = pkg.rounds.find((row) => row.roundNumber === roundNumber);
  if (!player || !round) return null;
  return player.teamKey === 'teamA' ? round.teamASide : round.teamBSide;
}

function throwerFrameAt(
  replay: DemoPackage['replay'],
  roundNumber: number,
  playerIndex: number,
  tick: number,
): { track: ReplayPlayerTrack; frameIndex: number } | null {
  if (!replay) return null;
  const replayRound = replay.rounds.find((row) => row.roundNumber === roundNumber);
  if (!replayRound) return null;
  const track = replayRound.players.find((player) => player.playerIndex === playerIndex);
  if (!track) return null;
  if (
    replayRound.frameCount <= 0 ||
    replayRound.tickStep <= 0 ||
    tick < replayRound.startTick ||
    tick > replayRound.startTick + (replayRound.frameCount - 1) * replayRound.tickStep
  )
    return null;
  const frameIndex = Math.max(
    0,
    Math.min(
      replayRound.frameCount - 1,
      Math.round((tick - replayRound.startTick) / replayRound.tickStep),
    ),
  );
  return { track, frameIndex };
}

function practicePoseAt(
  columns: ReturnType<typeof decodeTrackColumns>,
  frameIndex: number,
): GrenadeObservation['practicePose'] {
  const x = columns.x[frameIndex];
  const y = columns.y[frameIndex];
  const z = columns.z[frameIndex];
  const yaw = columns.yaw[frameIndex];
  const pitch = columns.pitch[frameIndex];
  if (![x, y, z, yaw, pitch].every((value) => value != null && Number.isFinite(value))) return null;
  return { position: { x: x!, y: y!, z: z! }, yaw: yaw!, pitch: pitch! };
}

function effectCalloutFor(
  grid: CalloutGrid | null,
  point: Vec3,
): {
  callout: string | null;
  confidence: number | null;
  samples: number | null;
  source: 'exact' | 'nearby' | null;
  distance: number | null;
} {
  if (!grid)
    return { callout: null, confidence: null, samples: null, source: null, distance: null };
  const result = calloutNear(grid, point, { horizontalRadius: 20, verticalRadius: 40 });
  return result
    ? {
        callout: result.callout,
        confidence: result.confidence,
        samples: result.samples,
        source: result.source,
        distance: result.distance,
      }
    : { callout: null, confidence: null, samples: null, source: null, distance: null };
}

export function extractMatchLineupObservations(
  pkg: DemoPackage,
  options: { matchId: string; calloutGrid?: CalloutGrid | null },
): MatchLineupObservations {
  const { matchId, calloutGrid: grid = null } = options;
  const { replay } = pkg;
  const roundsByNumber = new Map(pkg.rounds.map((round) => [round.roundNumber, round]));
  // Keep the requested frames, not every decoded trajectory, until projection.
  const requests = new Map<ReplayPlayerTrack, Array<[number, GrenadeObservation]>>();
  const grenades = (pkg.grenades ?? []).map((grenade) => {
    const round = roundsByNumber.get(grenade.roundNumber);
    const player = pkg.players[grenade.throwerIndex];
    const effect = effectCalloutFor(grid, grenade.effectPosition);
    const observation: GrenadeObservation = {
      roundNumber: grenade.roundNumber,
      grenade: grenade.grenade,
      throwerIndex: grenade.throwerIndex,
      throwTick: grenade.throwTick,
      throwPosition: grenade.throwPosition,
      effectPosition: grenade.effectPosition,
      practicePose: null,
      freezeEndTick: round?.freezeEndTick ?? 0,
      throwerPlaceName: null,
      effectCallout: effect.callout,
      effectCalloutConfidence: effect.confidence,
      effectCalloutSamples: effect.samples,
      side: sideOf(pkg, grenade.throwerIndex, grenade.roundNumber),
      teamKey: player?.teamKey ?? null,
    };
    const frame = throwerFrameAt(
      replay,
      grenade.roundNumber,
      grenade.throwerIndex,
      grenade.throwTick,
    );
    if (replay && frame) {
      const { track, frameIndex } = frame;
      const placeIndex = track.place[frameIndex];
      observation.throwerPlaceName =
        placeIndex == null || placeIndex < 0 || placeIndex >= replay.placeDict.length
          ? null
          : replay.placeDict[placeIndex] || null;
      const trackRequests = requests.get(track);
      if (trackRequests) trackRequests.push([frameIndex, observation]);
      else requests.set(track, [[frameIndex, observation]]);
    }
    return observation;
  });
  if (replay) {
    for (const [track, trackRequests] of requests) {
      const columns = decodeTrackColumns(track, replay.meta);
      for (const [frameIndex, observation] of trackRequests) {
        observation.practicePose = practicePoseAt(columns, frameIndex);
      }
    }
  }
  return {
    matchId,
    mapName: pkg.match.mapName,
    tickrate: pkg.match.tickrate || 64,
    roundWinners: pkg.rounds.map((round) => [round.roundNumber, round.winnerTeamKey]),
    grenades,
  };
}
