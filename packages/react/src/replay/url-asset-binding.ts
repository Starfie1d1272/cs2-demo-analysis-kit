import type { MapView } from '@cs2dak/presentation';
import type {
  RadarAssetFloor,
  RadarAssetProvider,
  RadarMapAssetDescriptor,
  RadarMapInfo,
  RadarVerifiedMapAssets,
} from '@cs2-toolkit/radar';

const provider: RadarAssetProvider = {
  getItemIconAsset: () => null,
  loadImage(url, signal) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const image = new Image();
      image.crossOrigin = 'anonymous';
      const cleanup = () => {
        image.onload = null;
        image.onerror = null;
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        cleanup();
        image.removeAttribute('src');
        reject(signal?.reason);
      };
      image.onload = () => {
        cleanup();
        resolve(image);
      };
      image.onerror = () => {
        cleanup();
        reject(new Error(`Unable to load radar image: ${url}`));
      };
      signal?.addEventListener('abort', abort, { once: true });
      image.src = url;
    });
  },
};

export function createUrlRadarAssetBinding(
  map: Pick<MapView, 'radarImageUrl' | 'lowerRadarImageUrl'>,
  mapInfo: RadarMapInfo,
): { provider: RadarAssetProvider; verifiedAssets: RadarVerifiedMapAssets } | null {
  if (!map.radarImageUrl) return null;
  const { mapId, calibration, calibrationSha256 } = mapInfo;
  const descriptor = (floor: RadarAssetFloor, url: string): RadarMapAssetDescriptor => ({
    mapId,
    floor,
    url,
    width: calibration.referenceSize,
    height: calibration.referenceSize,
    origin: 'custom',
    vtexSha256: null,
    outputSha256: null,
    calibrationSha256,
  });
  const floors: RadarVerifiedMapAssets['floors'] = {
    default: descriptor('default', map.radarImageUrl),
    ...(mapInfo.requiredFloors.includes('lower') && map.lowerRadarImageUrl
      ? { lower: descriptor('lower', map.lowerRadarImageUrl) }
      : {}),
  };
  return {
    provider,
    verifiedAssets: {
      mapId,
      calibrationSha256,
      requiredFloors: floors.lower ? ['default', 'lower'] : ['default'],
      floors,
    },
  };
}
