import { useCallback, useEffect, useState } from 'react';
import {
  checkMapAssetCompatibility,
  loadAssetProvider,
  type RadarAssetProvider,
} from '@cs2-toolkit/assets';
import { getLatestSnapshot, resolveSnapshot } from '@cs2-toolkit/game-data';
import { getMapDefinition } from '@cs2dak/maps/calibration';

export const STUDIO_ASSETS_BASE_URL = './vendor/cs2-assets';

export type StudioMapAssetStatus = 'Verified' | 'Reference' | 'Unavailable';

export interface StudioMapAssetContext {
  gameBuild?: number | string;
  matchDate?: string;
  provider?: RadarAssetProvider | null;
}

export interface StudioMapAssetsResolution {
  status: StudioMapAssetStatus;
  mapId: string | null;
  upperUrl: string | null;
  lowerUrl: string | null;
  calibrationSha256: string | null;
  revision: string | null;
  reason?: string;
}

export function loadStudioAssetProvider(): Promise<RadarAssetProvider> {
  return loadAssetProvider({ baseUrl: STUDIO_ASSETS_BASE_URL });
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

export async function resolveStudioMapAssets(
  mapName: string,
  context?: StudioMapAssetContext,
): Promise<StudioMapAssetsResolution> {
  const gameBuild =
    context?.gameBuild != null && String(context.gameBuild).trim() !== ''
      ? String(context.gameBuild).trim()
      : undefined;

  const snapshotResult = resolveSnapshot({
    mode: 'historical',
    ...(gameBuild ? { gameBuild } : {}),
  });
  const snapshot = snapshotResult.snapshot ?? getLatestSnapshot();
  const mapDef = getMapDefinition(mapName, snapshot) ?? getMapDefinition(mapName);

  if (!mapDef) {
    return {
      status: 'Unavailable',
      mapId: null,
      upperUrl: null,
      lowerUrl: null,
      calibrationSha256: null,
      revision: snapshotResult.revision ?? null,
      reason: 'unknown-map',
    };
  }

  let provider: RadarAssetProvider | null = context?.provider ?? null;
  if (context?.provider === undefined) {
    try {
      provider = await loadStudioAssetProvider();
    } catch (error) {
      return {
        status: 'Unavailable',
        mapId: mapDef.id,
        upperUrl: null,
        lowerUrl: null,
        calibrationSha256: mapDef.calibration.calibrationSha256,
        revision: snapshot.manifest.revision,
        reason: error instanceof Error ? error.message : 'asset-provider-load-failed',
      };
    }
  }

  if (!provider) {
    return {
      status: 'Unavailable',
      mapId: mapDef.id,
      upperUrl: null,
      lowerUrl: null,
      calibrationSha256: mapDef.calibration.calibrationSha256,
      revision: snapshot.manifest.revision,
      reason: 'asset-provider-unavailable',
    };
  }

  const urls = getRadarImageUrls(provider, mapDef.id);
  if (!urls.upperUrl) {
    return {
      status: 'Unavailable',
      mapId: mapDef.id,
      upperUrl: null,
      lowerUrl: null,
      calibrationSha256: mapDef.calibration.calibrationSha256,
      revision: snapshot.manifest.revision,
      reason: 'radar-asset-missing',
    };
  }

  const compatibility = checkMapAssetCompatibility(mapDef, provider);
  if (!compatibility.compatible) {
    return {
      status: 'Unavailable',
      mapId: mapDef.id,
      upperUrl: null,
      lowerUrl: null,
      calibrationSha256: mapDef.calibration.calibrationSha256,
      revision: snapshot.manifest.revision,
      reason: compatibility.reason ?? 'asset-incompatible',
    };
  }

  return {
    status: snapshotResult.status === 'exact' ? 'Verified' : 'Reference',
    mapId: mapDef.id,
    upperUrl: urls.upperUrl,
    lowerUrl: urls.lowerUrl,
    calibrationSha256: mapDef.calibration.calibrationSha256,
    revision: snapshot.manifest.revision,
  };
}

export interface StudioMapAssetsHookState extends StudioMapAssetsResolution {
  loading: boolean;
  retry: () => void;
}

export function useStudioMapAssets(
  mapName: string | null | undefined,
  context?: { gameBuild?: number | string; matchDate?: string },
): StudioMapAssetsHookState {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Omit<StudioMapAssetsHookState, 'retry'>>({
    loading: Boolean(mapName),
    status: 'Unavailable',
    mapId: null,
    upperUrl: null,
    lowerUrl: null,
    calibrationSha256: null,
    revision: null,
  });

  const retry = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!mapName) {
      setState({
        loading: false,
        status: 'Unavailable',
        mapId: null,
        upperUrl: null,
        lowerUrl: null,
        calibrationSha256: null,
        revision: null,
        reason: 'missing-map-name',
      });
      return;
    }

    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true }));

    void resolveStudioMapAssets(mapName, {
      gameBuild: context?.gameBuild,
      matchDate: context?.matchDate,
    }).then((resolved) => {
      if (!cancelled) {
        setState({ loading: false, ...resolved });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [mapName, context?.gameBuild, context?.matchDate, attempt]);

  return { ...state, retry };
}
