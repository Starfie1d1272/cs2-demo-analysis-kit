import { describe, expect, it } from 'vitest';
import { createAssetProvider } from '@cs2-toolkit/assets';
import { getLatestSnapshot } from '@cs2-toolkit/game-data';
import { getRadarImageUrls, resolveStudioMapAssets } from './radar-assets';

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
    expect(res.calibrationSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns Reference when historical gameBuild is missing or unknown', async () => {
    const missingBuild = await resolveStudioMapAssets('de_mirage', { provider });
    expect(missingBuild.status).toBe('Reference');
    expect(missingBuild.upperUrl).toBeTruthy();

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

    const noProvider = await resolveStudioMapAssets('de_nuke', { provider: null });
    expect(noProvider.status).toBe('Unavailable');
    expect(noProvider.reason).toBe('asset-provider-unavailable');
  });
});
