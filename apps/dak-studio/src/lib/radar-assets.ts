import { useEffect, useMemo, useState } from 'react';
import {
  checkMapAssetCompatibility,
  loadAssetProvider,
  type RadarAssetProvider,
  type VerifiedMapAssets as RadarVerifiedMapAssets,
} from '@cs2-toolkit/assets';
import {
  getMapCalibration,
  getMapDefinition,
  resolveMapSnapshot,
  type MapCalibration,
} from '@cs2dak/maps/calibration';

export const STUDIO_ASSETS_BASE_URL = './vendor/cs2-assets';

export type StudioMapAssetStatus = 'Verified' | 'Reference' | 'Unavailable';

export interface StudioMapAssetContext {
  revision?: string | null;
  gameBuild?: number | string | null;
  provider?: RadarAssetProvider | null;
}

export interface StudioMapAssetsResolution {
  status: StudioMapAssetStatus;
  mapId: string | null;
  upperUrl: string | null;
  lowerUrl: string | null;
  calibration: MapCalibration | null;
  calibrationSha256: string | null;
  revision: string | null;
  provider: RadarAssetProvider | null;
  verifiedAssets: RadarVerifiedMapAssets | null;
  reason?: string;
}

let cachedProvider: RadarAssetProvider | null = null;

export async function loadStudioAssetProvider(): Promise<RadarAssetProvider> {
  const provider = await loadAssetProvider({ baseUrl: STUDIO_ASSETS_BASE_URL });
  cachedProvider = provider;
  return provider;
}

export function getRadarImageUrls(
  provider: RadarAssetProvider,
  mapName: string,
): { upperUrl: string | null; lowerUrl: string | null } {
  const mapId = getMapDefinition(mapName)?.id ?? mapName;
  return {
    upperUrl: provider.getMapAsset(mapId, 'default')?.url ?? null,
    lowerUrl: provider.getMapAsset(mapId, 'lower')?.url ?? null,
  };
}

function unavailableResult(
  reason: string,
  extras: Partial<StudioMapAssetsResolution> = {},
): StudioMapAssetsResolution {
  return {
    status: 'Unavailable',
    mapId: null,
    upperUrl: null,
    lowerUrl: null,
    calibration: null,
    calibrationSha256: null,
    revision: null,
    provider: null,
    verifiedAssets: null,
    reason,
    ...extras,
  };
}

export function resolveStudioMapAssetsSync(
  mapName: string,
  provider: RadarAssetProvider,
  context?: { revision?: string | null; gameBuild?: number | string | null },
): StudioMapAssetsResolution {
  const hasBoundRevision = typeof context?.revision === 'string' && context.revision.trim() !== '';
  const { snapshot, exact: isExact } = resolveMapSnapshot({
    revision: context?.revision,
    gameBuild: context?.gameBuild,
  });
  if (hasBoundRevision && !isExact) {
    return unavailableResult('snapshot-unavailable');
  }
  const mapDef = getMapDefinition(mapName, snapshot);
  if (!mapDef) {
    return unavailableResult(isExact ? 'map-missing-in-snapshot' : 'unknown-map', {
      revision: snapshot.manifest.revision,
    });
  }

  const urls = getRadarImageUrls(provider, mapDef.id);
  if (!urls.upperUrl) {
    return unavailableResult('radar-asset-missing', {
      mapId: mapDef.id,
      calibrationSha256: mapDef.calibration.calibrationSha256,
      revision: snapshot.manifest.revision,
    });
  }

  const compatibility = checkMapAssetCompatibility(mapDef, provider);
  if (!compatibility.compatible) {
    return unavailableResult(compatibility.reason ?? 'asset-incompatible', {
      mapId: mapDef.id,
      calibrationSha256: mapDef.calibration.calibrationSha256,
      revision: snapshot.manifest.revision,
    });
  }

  return {
    provider,
    verifiedAssets: compatibility.verifiedAssets ?? null,
    status: isExact ? 'Verified' : 'Reference',
    mapId: mapDef.id,
    upperUrl: urls.upperUrl,
    lowerUrl: urls.lowerUrl,
    calibration: isExact ? getMapCalibration(mapDef.id, snapshot) : getMapCalibration(mapDef.id),
    calibrationSha256: mapDef.calibration.calibrationSha256,
    revision: snapshot.manifest.revision,
  };
}

export async function resolveStudioMapAssets(
  mapName: string,
  context?: StudioMapAssetContext,
): Promise<StudioMapAssetsResolution> {
  let provider: RadarAssetProvider | null = context?.provider ?? null;
  if (context?.provider === undefined) {
    try {
      provider = await loadStudioAssetProvider();
    } catch (error) {
      return unavailableResult(
        error instanceof Error ? error.message : 'asset-provider-load-failed',
      );
    }
  }

  if (!provider) {
    return unavailableResult('asset-provider-unavailable');
  }

  return resolveStudioMapAssetsSync(mapName, provider, {
    revision: context?.revision,
    gameBuild: context?.gameBuild,
  });
}

export interface StudioMapAssetsHookState extends StudioMapAssetsResolution {
  loading: boolean;
}

export function useStudioMapAssets(
  mapName: string | null | undefined,
  context?: { revision?: string | null; gameBuild?: number | string | null },
): StudioMapAssetsHookState {
  const [provider, setProvider] = useState<RadarAssetProvider | null>(() => cachedProvider);
  const [providerError, setProviderError] = useState<string | null>(null);

  useEffect(() => {
    if (provider) return;
    let cancelled = false;
    void loadStudioAssetProvider()
      .then((loaded) => {
        if (!cancelled) {
          setProvider(loaded);
          setProviderError(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setProviderError(error instanceof Error ? error.message : 'asset-provider-load-failed');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [provider]);

  const revision = context?.revision;
  const gameBuild = context?.gameBuild;
  return useMemo(() => {
    if (!mapName) return { loading: false, ...unavailableResult('missing-map-name') };
    if (providerError) return { loading: false, ...unavailableResult(providerError) };
    if (!provider) return { loading: true, ...unavailableResult('asset-provider-unavailable') };
    return {
      loading: false,
      ...resolveStudioMapAssetsSync(mapName, provider, { revision, gameBuild }),
    };
  }, [mapName, provider, providerError, revision, gameBuild]);
}
