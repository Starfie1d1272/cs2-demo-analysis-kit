import { useEffect, useState } from 'react';
import {
  checkMapAssetCompatibility,
  loadAssetProvider,
  type RadarAssetProvider,
} from '@cs2-toolkit/assets';
import { getLatestSnapshot, resolveSnapshot, type MapDefinition } from '@cs2-toolkit/game-data';
import { getMapDefinition, type MapCalibration } from '@cs2dak/maps/calibration';

export const STUDIO_ASSETS_BASE_URL = './vendor/cs2-assets';

export type StudioMapAssetStatus = 'Verified' | 'Reference' | 'Unavailable';

export interface StudioMapAssetContext {
  gameBuild?: number | string;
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

function toCalibrationFromDefinition(def: MapDefinition): MapCalibration {
  return {
    mapName: def.id,
    posX: def.calibration.posX,
    posY: def.calibration.posY,
    scale: def.calibration.scale,
    radarSize: def.calibration.referenceSize,
    ...(def.calibration.splitZ != null ? { lowerLevelMaxUnits: def.calibration.splitZ } : {}),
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
    reason,
    ...extras,
  };
}

export function resolveStudioMapAssetsSync(
  mapName: string,
  provider: RadarAssetProvider,
  context?: { gameBuild?: number | string },
): StudioMapAssetsResolution {
  const gameBuild =
    context?.gameBuild != null && String(context.gameBuild).trim() !== ''
      ? String(context.gameBuild).trim()
      : undefined;

  let isExact = false;
  let snapshot = getLatestSnapshot();
  if (gameBuild) {
    const snapshotResult = resolveSnapshot({ mode: 'historical', gameBuild });
    if (snapshotResult.status === 'exact') {
      isExact = true;
      snapshot = snapshotResult.snapshot;
    }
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
    status: isExact ? 'Verified' : 'Reference',
    mapId: mapDef.id,
    upperUrl: urls.upperUrl,
    lowerUrl: urls.lowerUrl,
    calibration: toCalibrationFromDefinition(mapDef),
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

  return resolveStudioMapAssetsSync(mapName, provider, { gameBuild: context?.gameBuild });
}

export interface StudioMapAssetsHookState extends StudioMapAssetsResolution {
  loading: boolean;
}

export function useStudioMapAssets(
  mapName: string | null | undefined,
  context?: { gameBuild?: number | string },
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

  if (!mapName) {
    return {
      loading: false,
      ...unavailableResult('missing-map-name'),
    };
  }

  if (providerError) {
    return {
      loading: false,
      ...unavailableResult(providerError),
    };
  }

  if (!provider) {
    return {
      loading: true,
      status: 'Unavailable',
      mapId: null,
      upperUrl: null,
      lowerUrl: null,
      calibration: null,
      calibrationSha256: null,
      revision: null,
    };
  }

  return {
    loading: false,
    ...resolveStudioMapAssetsSync(mapName, provider, { gameBuild: context?.gameBuild }),
  };
}
