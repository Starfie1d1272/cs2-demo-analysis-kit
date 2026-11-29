import {
  classifyMapLayer,
  getLatestSnapshot,
  getMap,
  normalizedToReferencePixel,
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

/** Dataset revision; metadata changes invalidate cached radar fields. */
export const MAP_CALIBRATION_VERSION = '2';

const STANDARD_CALIBRATION_MAPS = [
  'de_mirage',
  'de_dust2',
  'de_inferno',
  'de_anubis',
  'de_nuke',
  'de_ancient',
  'de_vertigo',
  'de_train',
  'de_overpass',
  'de_cache',
] as const;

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
  snapshot: GameDataSnapshot = getLatestSnapshot(),
): MapDefinition | null {
  return getMap(snapshot, mapName);
}

export function getCalibrationSha256(
  mapName: string,
  snapshot: GameDataSnapshot = getLatestSnapshot(),
): string | null {
  return getMap(snapshot, mapName)?.calibration.calibrationSha256 ?? null;
}

export const MAP_CALIBRATIONS: Record<string, MapCalibration> = Object.fromEntries(
  STANDARD_CALIBRATION_MAPS.flatMap((mapName) => {
    const def = getMapDefinition(mapName);
    return def ? [[mapName, toMapCalibration(def)] as const] : [];
  }),
);

export function getMapCalibration(
  mapName: string,
  snapshot?: GameDataSnapshot,
): MapCalibration | null {
  const def = getMapDefinition(mapName, snapshot);
  return def ? toMapCalibration(def) : null;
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
