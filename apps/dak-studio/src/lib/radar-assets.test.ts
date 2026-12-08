import { describe, expect, it } from 'vitest';
import { createAssetProvider } from '@cs2-toolkit/assets';
import { getLatestSnapshot } from '@cs2-toolkit/game-data';
import {
  getRadarImageUrls,
  resolveStudioMapAssets,
  resolveStudioMapAssetsSync,
} from './radar-assets';

describe('radar-assets', () => {
  const provider = createAssetProvider({ baseUrl: './vendor/cs2-assets' });
  const latestBuild = getLatestSnapshot().manifest.gameBuilds[0];

  it('resolves upper and lower radar URLs from provider', () => {
    const nuke = getRadarImageUrls(provider, 'de_nuke');
    expect(nuke.upperUrl).toContain('de_nuke');
    expect(nuke.lowerUrl).toContain('de_nuke');

    const mirage = getRadarImageUrls(provider, 'de_mirage');
    expect(mirage.upperUrl).toContain('de_mirage');
    expect(mirage.lowerUrl).toBeNull();
  });

  it('returns Verified when gameBuild matches snapshot and assets are compatible', async () => {
    const res = await resolveStudioMapAssets('de_nuke', {
      gameBuild: latestBuild,
      provider,
    });
    expect(res.status).toBe('Verified');
    expect(res.mapId).toBe('de_nuke');
    expect(res.upperUrl).toBeTruthy();
    expect(res.lowerUrl).toBeTruthy();
    expect(res.calibration?.mapName).toBe('de_nuke');
    expect(res.calibrationSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns Reference when historical gameBuild is missing or unknown', async () => {
    const missingBuild = await resolveStudioMapAssets('de_mirage', { provider });
    expect(missingBuild.status).toBe('Reference');
    expect(missingBuild.upperUrl).toBeTruthy();
    expect(missingBuild.calibration?.mapName).toBe('de_mirage');

    const oldBuild = await resolveStudioMapAssets('de_mirage', {
      gameBuild: '99999999',
      provider,
    });
    expect(oldBuild.status).toBe('Reference');
    expect(oldBuild.upperUrl).toBeTruthy();
  });

  it('returns Unavailable for unknown maps or missing provider', async () => {
    const unknown = await resolveStudioMapAssets('de_unknown_custom', { provider });
    expect(unknown.status).toBe('Unavailable');
    expect(unknown.upperUrl).toBeNull();
    expect(unknown.calibration).toBeNull();

    const noProvider = await resolveStudioMapAssets('de_nuke', { provider: null });
    expect(noProvider.status).toBe('Unavailable');
    expect(noProvider.reason).toBe('asset-provider-unavailable');
  });

  it('synchronously switches maps without stale URLs or calibrations', () => {
    const first = resolveStudioMapAssetsSync('de_mirage', provider);
    expect(first.mapId).toBe('de_mirage');
    expect(first.upperUrl).toContain('de_mirage');
    expect(first.lowerUrl).toBeNull();
    expect(first.calibration?.mapName).toBe('de_mirage');

    const second = resolveStudioMapAssetsSync('de_nuke', provider);
    expect(second.mapId).toBe('de_nuke');
    expect(second.upperUrl).toContain('de_nuke');
    expect(second.lowerUrl).toContain('de_nuke');
    expect(second.calibration?.mapName).toBe('de_nuke');

    const third = resolveStudioMapAssetsSync('de_mirage', provider);
    expect(third.mapId).toBe('de_mirage');
    expect(third.upperUrl).toContain('de_mirage');
    expect(third.lowerUrl).toBeNull();
    expect(third.calibration?.mapName).toBe('de_mirage');
  });

  it('returns Unavailable with map-missing-in-snapshot when exact build lacks the map', () => {
    const missing = resolveStudioMapAssetsSync('de_unknown_in_build', provider, {
      gameBuild: latestBuild,
    });
    expect(missing.status).toBe('Unavailable');
    expect(missing.reason).toBe('map-missing-in-snapshot');
    expect(missing.calibration).toBeNull();
    expect(missing.upperUrl).toBeNull();
  });

  it('reuses a bound revision and fails closed when an unknown bound revision is requested', () => {
    const latestRevision = getLatestSnapshot().manifest.revision;
    const bound = resolveStudioMapAssetsSync('de_nuke', provider, { revision: latestRevision });
    expect(bound.status).toBe('Verified');
    expect(bound.revision).toBe(latestRevision);
    expect(bound.verifiedAssets).not.toBeNull();

    const unknownBound = resolveStudioMapAssetsSync('de_nuke', provider, {
      revision: 'unknown-historical-rev',
    });
    expect(unknownBound.status).toBe('Unavailable');
    expect(unknownBound.reason).toBe('snapshot-unavailable');
    expect(unknownBound.provider).toBeNull();
    expect(unknownBound.verifiedAssets).toBeNull();
    expect(unknownBound.calibration).toBeNull();
  });
});
