import {
  getItem,
  getItemDisplayName,
  getLatestSnapshot,
  type GameDataSnapshot,
} from '@cs2-toolkit/game-data';
import { normalizeWeapon } from './weapon-utils.js';

/**
 * DAK Chinese utility display labels.
 * Canonical weapon identity and English display names live in `@cs2-toolkit/game-data`.
 */
const CHINESE_UTILITY_LABELS: Readonly<Record<string, string>> = {
  weapon_hegrenade: 'HE 手雷',
  weapon_flashbang: '闪光弹',
  weapon_smokegrenade: '烟雾弹',
  weapon_molotov: '燃烧弹',
  weapon_incgrenade: '燃烧弹',
  weapon_decoy: '诱饵弹',
};

/**
 * Map a raw weapon code to a stable display name.
 *
 * Delegates canonical weapon identity and English display names to
 * `@cs2-toolkit/game-data` (using `'auto'` alias resolution so short demo codes
 * such as `sg553`, `galil`, `usp`, `cz75`, and `zeus` resolve cleanly), while
 * retaining DAK's Chinese utility labels and generic `'knife'` collapsing.
 */
export function displayWeaponName(
  raw: string,
  snapshot: GameDataSnapshot = getLatestSnapshot(),
): string {
  const normalized = normalizeWeapon(raw);
  if (!normalized) {
    return raw;
  }
  // Catch all knife/blade variants (including display strings like "M9 Bayonet"):
  if (normalized.includes('knife') || normalized.includes('bayonet') || normalized === 'karambit') {
    return 'knife';
  }
  const item = getItem(snapshot, normalized, 'auto');
  if (item) {
    if (item.category === 'knife') {
      return 'knife';
    }
    if (Object.hasOwn(CHINESE_UTILITY_LABELS, item.id)) {
      return CHINESE_UTILITY_LABELS[item.id]!;
    }
    return getItemDisplayName(snapshot, item.id) ?? normalized;
  }
  return normalized;
}
