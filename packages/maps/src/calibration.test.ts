import {
  getLatestSnapshot,
  SnapshotConflictError,
  type GameDataSnapshot,
} from '@cs2-toolkit/game-data';
import { describe, expect, it } from 'vitest';
import {
  MAP_CALIBRATIONS,
  MAP_CALIBRATION_VERSION,
  getCalibrationSha256,
  getMapCalibration,
  getMapDefinition,
  hasLowerLevel,
  resolveMapSnapshot,
  levelAt,
  worldToRadar,
} from './calibration.js';
import { ACTIVE_DUTY_MAPS, SPATIAL_ASSET_MAPS } from './map-pool.js';

describe('calibration', () => {
  it('derives frozen MAP_CALIBRATIONS from @cs2-toolkit/game-data and caches default lookups', () => {
    expect(MAP_CALIBRATION_VERSION).toBe('2');
    expect(Object.isFrozen(MAP_CALIBRATIONS)).toBe(true);
    expect(Object.keys(MAP_CALIBRATIONS).length).toBeGreaterThanOrEqual(10);
    expect(getMapCalibration('de_nuke')).toBe(MAP_CALIBRATIONS.de_nuke);
    expect(getMapCalibration('unknown_map')).toBeNull();
  });

  it('preserves dual-level Z thresholds for nuke (-495), train (-50), and vertigo (11700)', () => {
    const nuke = getMapCalibration('de_nuke')!;
    const train = getMapCalibration('de_train')!;
    const vertigo = getMapCalibration('de_vertigo')!;
    const mirage = getMapCalibration('de_mirage')!;

    expect(hasLowerLevel(nuke)).toBe(true);
    expect(hasLowerLevel(train)).toBe(true);
    expect(hasLowerLevel(vertigo)).toBe(true);
    expect(hasLowerLevel(mirage)).toBe(false);

    expect(levelAt(-495.01, nuke)).toBe('lower');
    expect(levelAt(-495, nuke)).toBe('upper');
    expect(levelAt(-50.01, train)).toBe('lower');
    expect(levelAt(-50, train)).toBe('upper');
    expect(levelAt(11699.99, vertigo)).toBe('lower');
    expect(levelAt(11700, vertigo)).toBe('upper');
    expect(levelAt(0, mirage)).toBe('upper');
  });

  it('projects world coordinates to radar pixels with pad = 96 bounds', () => {
    const train = getMapCalibration('de_train')!;
    expect(worldToRadar({ x: train.posX, y: train.posY }, train)).toEqual({
      x: 0,
      y: 0,
      outOfBounds: false,
    });

    const center = worldToRadar(
      {
        x: train.posX + train.scale * (train.radarSize / 2),
        y: train.posY - train.scale * (train.radarSize / 2),
      },
      train,
    );
    expect(center.x).toBeCloseTo(512, 6);
    expect(center.y).toBeCloseTo(512, 6);
    expect(center.outOfBounds).toBe(false);

    const innerMin = worldToRadar(
      { x: train.posX - 96 * train.scale, y: train.posY + 96 * train.scale },
      train,
    );
    expect(innerMin.x).toBeCloseTo(-96, 6);
    expect(innerMin.y).toBeCloseTo(-96, 6);
    expect(innerMin.outOfBounds).toBe(false);

    const innerMax = worldToRadar(
      {
        x: train.posX + (train.radarSize + 96) * train.scale,
        y: train.posY - (train.radarSize + 96) * train.scale,
      },
      train,
    );
    expect(innerMax.x).toBeCloseTo(1120, 6);
    expect(innerMax.y).toBeCloseTo(1120, 6);
    expect(innerMax.outOfBounds).toBe(false);

    const outerLeft = worldToRadar(
      { x: train.posX - 96.5 * train.scale, y: train.posY },
      train,
    );
    expect(outerLeft.outOfBounds).toBe(true);

    const outerBottom = worldToRadar(
      { x: train.posX, y: train.posY - (train.radarSize + 96.5) * train.scale },
      train,
    );
    expect(outerBottom.outOfBounds).toBe(true);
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

  it('resolves historical snapshots by revision or gameBuild and falls back safely on unknown selectors', () => {
    const byBuild = resolveMapSnapshot({ gameBuild: '26879581' });
    expect(byBuild.exact).toBe(true);
    expect(byBuild.revision).toBe('2026-11-23-build-26879581');

    const byRevision = resolveMapSnapshot({ revision: byBuild.revision });
    expect(byRevision.exact).toBe(true);
    expect(byRevision.snapshot).toBe(byBuild.snapshot);

    const unknown = resolveMapSnapshot({ revision: 'unknown-historical-rev' });
    expect(unknown.exact).toBe(false);
    expect(unknown.revision).toBe(byBuild.revision);

    expect(getMapCalibration('de_nuke', { revision: byBuild.revision })).toBe(
      MAP_CALIBRATIONS.de_nuke,
    );
    expect(getMapDefinition('de_nuke', { gameBuild: '26879581' })?.id).toBe('de_nuke');
    // Unknown revision + known gameBuild honors exact gameBuild rather than degrading to latest
    const unknownRevKnownBuild = resolveMapSnapshot({
      revision: 'unknown-historical-rev',
      gameBuild: '26879581',
    });
    expect(unknownRevKnownBuild.exact).toBe(true);
    expect(unknownRevKnownBuild.revision).toBe(byBuild.revision);
    // Explicit bound revision fails closed rather than silently falling back to latest
    expect(getMapCalibration('de_nuke', { revision: 'unknown-historical-rev' })).toBeNull();
    expect(getMapDefinition('de_nuke', { revision: 'unknown-historical-rev' })).toBeNull();
    // Unbound / legacy callers without a revision still use the reference (latest) calibration
    expect(getMapCalibration('de_nuke', { revision: null })).toBe(MAP_CALIBRATIONS.de_nuke);
    expect(() =>
      resolveMapSnapshot({ revision: byBuild.revision, gameBuild: '99999999' }),
    ).toThrow(SnapshotConflictError);
  });

  it('uses distinct historical map calibration rather than latest when a historical snapshot differs', () => {
    const latest = getLatestSnapshot();
    const baseNuke = latest.maps.maps.de_nuke!;
    const historicalSnapshot: GameDataSnapshot = {
      ...latest,
      manifest: { ...latest.manifest, revision: '2024-01-01-historical-nuke' },
      maps: {
        ...latest.maps,
        maps: {
          ...latest.maps.maps,
          de_nuke: {
            ...baseNuke,
            calibration: {
              ...baseNuke.calibration,
              posX: -3000,
              posY: 2500,
              scale: 6,
              splitZ: -400,
            },
          },
        },
      },
    };

    const histCal = getMapCalibration('de_nuke', historicalSnapshot)!;
    expect(histCal).not.toBe(MAP_CALIBRATIONS.de_nuke);
    expect(histCal.posX).toBe(-3000);
    expect(histCal.scale).toBe(6);
    expect(histCal.lowerLevelMaxUnits).toBe(-400);
    // z = -450 is lower under historical splitZ (-400), but upper under latest splitZ (-495)
    expect(levelAt(-450, histCal)).toBe('lower');
    expect(levelAt(-450, MAP_CALIBRATIONS.de_nuke!)).toBe('upper');
    expect(worldToRadar({ x: -3000, y: 2500 }, histCal)).toEqual({
      x: 0,
      y: 0,
      outOfBounds: false,
    });
  });
});
