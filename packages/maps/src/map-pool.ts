import { getLatestSnapshot, getMapPools } from '@cs2-toolkit/game-data';

/** Current Valve Active Duty pool; sourced from @cs2-toolkit/game-data snapshot.
 * This describes product rotation, not spatial asset availability.
 */
export const ACTIVE_DUTY_MAPS = getMapPools(getLatestSnapshot()).premier.maps;
export type ActiveDutyMap = (typeof ACTIVE_DUTY_MAPS)[number];

/** Checked-in nav/route coverage; historical maps remain available. */
export const SPATIAL_ASSET_MAPS = [
  'de_ancient',
  'de_anubis',
  'de_dust2',
  'de_inferno',
  'de_mirage',
  'de_nuke',
  'de_overpass',
] as const;
export type SpatialAssetMap = (typeof SPATIAL_ASSET_MAPS)[number];
