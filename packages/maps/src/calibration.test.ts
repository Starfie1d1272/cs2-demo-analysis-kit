import { describe, expect, it } from 'vitest';
import {
  MAP_CALIBRATIONS,
  MAP_CALIBRATION_VERSION,
  getCalibrationSha256,
  getMapCalibration,
  getMapDefinition,
  hasLowerLevel,
  levelAt,
  worldToRadar,
} from './calibration.js';
import { ACTIVE_DUTY_MAPS, SPATIAL_ASSET_MAPS } from './map-pool.js';

describe('calibration', () => {
  it('exposes the 10 standard calibrations from @cs2-toolkit/game-data', () => {
    expect(MAP_CALIBRATION_VERSION).toBe('2');
    expect(Object.keys(MAP_CALIBRATIONS)).toHaveLength(10);
    expect(getMapCalibration('unknown_map')).toBeNull();
  });

  it('preserves dual-level Z thresholds for nuke, vertigo, and train', () => {
    const nuke = getMapCalibration('de_nuke');
    const vertigo = getMapCalibration('de_vertigo');
    const train = getMapCalibration('de_train');
    const mirage = getMapCalibration('de_mirage');

    expect(nuke).not.toBeNull();
    expect(vertigo).not.toBeNull();
    expect(train).not.toBeNull();
    expect(mirage).not.toBeNull();

    expect(hasLowerLevel(nuke!)).toBe(true);
    expect(hasLowerLevel(vertigo!)).toBe(true);
    expect(hasLowerLevel(train!)).toBe(true);
    expect(hasLowerLevel(mirage!)).toBe(false);

    expect(levelAt(-496, nuke!)).toBe('lower');
    expect(levelAt(-495, nuke!)).toBe('upper');
    expect(levelAt(-51, train!)).toBe('lower');
    expect(levelAt(-50, train!)).toBe('upper');
    expect(levelAt(0, mirage!)).toBe('upper');
  });

  it('projects world coordinates to radar pixels', () => {
    const train = getMapCalibration('de_train')!;
    expect(worldToRadar({ x: train.posX, y: train.posY }, train)).toEqual({
      x: 0,
      y: 0,
      outOfBounds: false,
    });
  });

  it('returns MapDefinition and calibrationSha256', () => {
    const def = getMapDefinition('de_nuke');
    expect(def).not.toBeNull();
    expect(def?.id).toBe('de_nuke');
    const sha = getCalibrationSha256('de_nuke');
    expect(sha).toBe(def?.calibration.calibrationSha256);
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
    expect(getCalibrationSha256('not_a_map')).toBeNull();
  });

  it('derives ACTIVE_DUTY_MAPS from @cs2-toolkit/game-data while keeping SPATIAL_ASSET_MAPS', () => {
    expect(ACTIVE_DUTY_MAPS).toContain('de_nuke');
    expect(ACTIVE_DUTY_MAPS).toContain('de_cache');
    expect(ACTIVE_DUTY_MAPS).not.toContain('de_overpass');
    expect(SPATIAL_ASSET_MAPS).toContain('de_overpass');
  });
});
