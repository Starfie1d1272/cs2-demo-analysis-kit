import {
  classifyMapLayer,
  getLatestSnapshot,
  getMap,
  normalizedToReferencePixel,
  resolveSnapshot,
  SnapshotNotFoundError,
  worldToNormalized,
  type GameDataSnapshot,
  type MapDefinition,
} from '@cs2-toolkit/game-data';

/** Pure overview calibration: no runtime imports or spatial assets. */
export interface MapCalibration {
  mapName: string;
  posX: number;
  posY: number;
  scale: number;
  radarSize: number;
  lowerLevelMaxUnits?: number;
}

export interface RadarPoint {
  x: number;
  y: number;
  outOfBounds: boolean;
}

export interface MapSnapshotContext {
  readonly revision?: string | null;
  readonly gameBuild?: string | number | null;
  /**
   * When true, callers reading an already-bound `revision` / `gameBuild` do not
   * silently fall back to `latest` if the requested historical snapshot is unavailable.
   */
  readonly strict?: boolean;
}

export interface ResolvedMapSnapshot {
  readonly snapshot: GameDataSnapshot;
  readonly revision: string;
  readonly exact: boolean;
}

/** Dataset revision; metadata changes invalidate cached radar fields. */
export const MAP_CALIBRATION_VERSION = '2';

function isGameDataSnapshot(
  value: GameDataSnapshot | MapSnapshotContext | null | undefined,
): value is GameDataSnapshot {
  return value != null && typeof value === 'object' && 'manifest' in value && 'maps' in value;
}

/**
 * Resolve a historical `@cs2-toolkit/game-data` snapshot from an analysis context
 * (`revision` or `gameBuild`), propagating `SnapshotConflictError` when both
 * selectors disagree and falling back to the latest snapshot (`exact: false`)
 * when unrecognized or omitted.
 */
export function resolveMapSnapshot(context?: MapSnapshotContext | null): ResolvedMapSnapshot {
  const revision =
    typeof context?.revision === 'string' && context.revision.trim() !== ''
      ? context.revision.trim()
      : undefined;
  const gameBuild =
    context?.gameBuild != null && String(context.gameBuild).trim() !== ''
      ? String(context.gameBuild).trim()
      : undefined;

  if (revision || gameBuild) {
    try {
      const res = resolveSnapshot({
        mode: 'historical',
        ...(revision ? { revision } : {}),
        ...(gameBuild ? { gameBuild } : {}),
      });
      if (res.status === 'exact') {
        return { snapshot: res.snapshot, revision: res.revision, exact: true };
      }
    } catch (error) {
      // Never swallow SnapshotConflictError when revision & gameBuild disagree.
      if (!(error instanceof SnapshotNotFoundError)) throw error;
      // If revision is unrecognized but gameBuild is provided, still honor exact gameBuild.
      if (gameBuild) {
        const byBuild = resolveSnapshot({ mode: 'historical', gameBuild });
        if (byBuild.status === 'exact') {
          return { snapshot: byBuild.snapshot, revision: byBuild.revision, exact: true };
        }
      }
    }
  }

  const latest = getLatestSnapshot();
  return { snapshot: latest, revision: latest.manifest.revision, exact: false };
}

function resolveSnapshotArg(
  snapshotOrContext?: GameDataSnapshot | MapSnapshotContext | null,
): GameDataSnapshot | null {
  if (isGameDataSnapshot(snapshotOrContext)) return snapshotOrContext;
  const resolved = resolveMapSnapshot(snapshotOrContext);
  if (snapshotOrContext?.strict && !resolved.exact) return null;
  return resolved.snapshot;
}

function toMapCalibration(def: MapDefinition): MapCalibration {
  return {
    mapName: def.id,
    posX: def.calibration.posX,
    posY: def.calibration.posY,
    scale: def.calibration.scale,
    radarSize: def.calibration.referenceSize,
    ...(def.calibration.splitZ != null ? { lowerLevelMaxUnits: def.calibration.splitZ } : {}),
  };
}

export function getMapDefinition(
  mapName: string,
  snapshotOrContext?: GameDataSnapshot | MapSnapshotContext | null,
): MapDefinition | null {
  const snapshot = resolveSnapshotArg(snapshotOrContext);
  return snapshot ? getMap(snapshot, mapName) : null;
}

export function getCalibrationSha256(
  mapName: string,
  snapshotOrContext?: GameDataSnapshot | MapSnapshotContext | null,
): string | null {
  const snapshot = resolveSnapshotArg(snapshotOrContext);
  return snapshot ? (getMap(snapshot, mapName)?.calibration.calibrationSha256 ?? null) : null;
}

export const MAP_CALIBRATIONS: Readonly<Record<string, MapCalibration>> = Object.freeze(
  Object.fromEntries(
    Object.values(getLatestSnapshot().maps.maps).map((def) => [def.id, toMapCalibration(def)]),
  ),
);

export function getMapCalibration(
  mapName: string,
  snapshotOrContext?: GameDataSnapshot | MapSnapshotContext | null,
): MapCalibration | null {
  if (snapshotOrContext == null) {
    const def = getMapDefinition(mapName);
    return def ? (MAP_CALIBRATIONS[def.id] ?? toMapCalibration(def)) : null;
  }
  const snapshot = resolveSnapshotArg(snapshotOrContext);
  if (!snapshot) return null;
  const def = getMap(snapshot, mapName);
  if (!def) return null;
  if (snapshot === getLatestSnapshot()) {
    return MAP_CALIBRATIONS[def.id] ?? toMapCalibration(def);
  }
  return toMapCalibration(def);
}

export type MapLevel = 'upper' | 'lower';

/** 该地图是否有上下双层雷达（de_nuke / de_vertigo / de_train）。 */
export function hasLowerLevel(calibration: MapCalibration): boolean {
  return calibration.lowerLevelMaxUnits != null;
}

/** 按 z 高度判定实体属于上层还是下层；单层地图恒为 "upper"。 */
export function levelAt(z: number, calibration: MapCalibration): MapLevel {
  return classifyMapLayer(z, { splitZ: calibration.lowerLevelMaxUnits ?? null }) === 'lower'
    ? 'lower'
    : 'upper';
}

export function worldToRadar(
  point: { x: number; y: number },
  calibration: MapCalibration,
): RadarPoint {
  const pt = normalizedToReferencePixel(
    worldToNormalized(point, {
      posX: calibration.posX,
      posY: calibration.posY,
      scale: calibration.scale,
      referenceSize: calibration.radarSize,
    }),
    { referenceSize: calibration.radarSize },
  );
  const pad = 96;

  return {
    x: pt.x,
    y: pt.y,
    outOfBounds:
      pt.x < -pad ||
      pt.x > calibration.radarSize + pad ||
      pt.y < -pad ||
      pt.y > calibration.radarSize + pad,
  };
}
