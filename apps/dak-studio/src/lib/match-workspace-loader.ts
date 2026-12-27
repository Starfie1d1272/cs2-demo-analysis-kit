import { buildWorkspaceReplay } from '@cs2dak/analytics';
import type { MapView, WorkspaceReplay } from '@cs2dak/presentation';
import { analyzeMatchWorkspace } from '@cs2dak/pipeline';
import type { MatchWorkspaceModel } from '@cs2dak/presentation';
import { getDemoPackage } from './library';
import { resolveStudioMapAssets } from './radar-assets';

/**
 * 单场工作台 model 懒算：从 ZIP 重建 pkg 再构 workspace。
 * 不在导入时持久化（workspace model 单场 ~35MB，整包全量分析，是导入内存/耗时大头），
 * 只在打开该场工作台/教练回放时按需构建——与 getDemoPackage 同款懒加载策略。
 */
export async function loadMatchWorkspaceModel(demoId: string): Promise<MatchWorkspaceModel> {
  const pkg = await getDemoPackage(demoId);
  const mapAssets = await resolveStudioMapAssets(pkg.match.mapName);
  return analyzeMatchWorkspace(pkg, {
    radarImageUrl: mapAssets.upperUrl,
    lowerRadarImageUrl: mapAssets.lowerUrl,
    radarAssetStatus: mapAssets.status,
    radarAssetRevision: mapAssets.revision,
  });
}

/** Decode only the replay projection; no scoreboard or round-result analysis runs here. */
export async function loadRawMatchReplay(
  demoId: string,
): Promise<{ replay: WorkspaceReplay; map: MapView }> {
  const pkg = await getDemoPackage(demoId);
  const mapAssets = await resolveStudioMapAssets(pkg.match.mapName);
  return {
    replay: buildWorkspaceReplay(pkg),
    map: {
      name: pkg.match.mapName,
      radarImageUrl: mapAssets.upperUrl,
      lowerRadarImageUrl: mapAssets.lowerUrl,
      calibrated: !!mapAssets.calibration,
      assetStatus: mapAssets.status,
      assetRevision: mapAssets.revision,
    },
  };
}
