import { PLAYER_INSIGHT_FACT_VERSION } from '@cs2dak/analytics';
import { CORE_ANALYSIS_VERSION } from '@cs2dak/core';
import { MAP_INTELLIGENCE_FACT_VERSION, TACTICAL_FACT_VERSION } from '@cs2dak/tactics';

/**
 * 分析能力的版本中枢：把 ZIP 合同、facts 存储布局和各 facts producer 分开记录。
 *
 * 两个维度决定一场 demo 的数据是否需要重建，对应两条不同代价的链路：
 * - `factsRevision` 不一致 → facts 派生口径或存储形状变了，从已持久化的 v3 ZIP **重榨 facts** 即可
 *   （不需要 .dem / cs2df，见 library.ts 的 rebuildFactsFromZip）。任一 facts 口径变更
 *   （新增"最佳闪光"等）都体现为对应 producer version 或 storage version 变化。
 * - `supportedFormatVersions` 列出已知版本，实际读取由格式层校验 3.x；
 *   `preferredFormatVersion` 表示导出器首选格式，来源版本取自 ZIP。
 *
 * `appVersion` 经 vite define `__APP_VERSION__` 注入；node 测试环境无此 define，用 typeof
 * 守卫安全降级（不 import ./update，避免顶层 ReferenceError 拖累引用本模块的测试）。
 */

declare const __APP_VERSION__: string;
declare const __STATS_SDK_VERSION__: string;

const statsSdkVersion = typeof __STATS_SDK_VERSION__ !== 'undefined' ? __STATS_SDK_VERSION__ : null;

const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev';

/** facts 行/命名空间及持久观察有效性语义版本；改变时递增。 */
export const FACTS_STORAGE_VERSION = 9;

/**
 * 历史 revision 中的 stats 标识固定为 0.1.1：后续 0.2.0 仅新增 JSON Schema，
 * 不改变 facts。此标识是口径 revision，不是当前 npm 版本；只有事实语义变化才更新。
 */
const TOURNAMENT_STATS_FACT_REVISION = '@cs2-toolkit/stats@0.1.1';

/** 当前 facts producer 口径集合；新增 producer 时在此显式登记。 */
export const FACTS_PRODUCER_REVISIONS = {
  tactical: TACTICAL_FACT_VERSION,
  mapIntelligence: MAP_INTELLIGENCE_FACT_VERSION,
  tournament: CORE_ANALYSIS_VERSION,
  tournamentStats: TOURNAMENT_STATS_FACT_REVISION,
  playerInsights: PLAYER_INSIGHT_FACT_VERSION,
} as const;

/** 显式组合 storage version 与所有 producer 口径，作为 facts 的唯一 revision。 */
export const FACTS_REVISION = [
  `storage:${FACTS_STORAGE_VERSION}`,
  ...Object.entries(FACTS_PRODUCER_REVISIONS)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, version]) => `${name}:${version}`),
].join('|');

export const ANALYSIS_MANIFEST = {
  /** 已知 v3 ZIP 版本；其余 3.x 可选扩展交给格式读取器判断。 */
  supportedFormatVersions: [
    'cs2-demo-format/3.0',
    'cs2-demo-format/3.1',
    'cs2-demo-format/3.2',
  ] as const,
  /** 导出器首选生成的 ZIP 合同版本。 */
  preferredFormatVersion: 'cs2-demo-format/3.2' as const,
  /** facts 存储与 producer revision；不一致 → 从已存 ZIP 重榨 facts 即可。 */
  factsRevision: FACTS_REVISION,
  /** 实际打包的 SDK 版本；只作为来源记录，不参与 factsRevision。 */
  statsSdkVersion,
  /** 报告模板版本。 */
  reportVersion: 1,
  /** 桌面应用版本（vite define）。 */
  appVersion,
} as const;

export type AnalysisManifest = typeof ANALYSIS_MANIFEST;

/** 一场 demo 导入时记录的构建版本，用于判定 facts 是否旧口径。 */
export interface BuiltWith {
  formatVersion: string;
  factsRevision: string;
  /** 旧条目未记录实际 SDK 版本，保留未知，不推断。 */
  statsSdkVersion?: string;
}

/** 用当前 manifest 标记构建版本（导入 / 重建 facts 时写入 entry）。 */
export function currentBuiltWith(sourceFormatVersion: string): BuiltWith {
  return {
    formatVersion: sourceFormatVersion,
    factsRevision: ANALYSIS_MANIFEST.factsRevision,
    ...(statsSdkVersion === null ? {} : { statsSdkVersion }),
  };
}

/** facts 是否为旧口径：缺 builtWith 或 factsRevision 的历史条目一定 stale。 */
export function isAnalysisStale(builtWith: BuiltWith | null | undefined): boolean {
  return builtWith?.factsRevision !== ANALYSIS_MANIFEST.factsRevision;
}
