import type { EvidenceRef } from '@cs2dak/presentation';
import type { BuiltWith } from './analysis-manifest';
import { hasCurrentAnalysis, matchIdForEntry, type StudioDemoEntry } from './demo-entry';

export interface StudioSourceRef {
  entryId: string;
  matchId: string;
  fileName: string;
  mapName: string;
  demoSha256: string | null;
  builtWith: BuiltWith | null;
}
export interface SavedEvidenceRef {
  id: string;
  source: StudioSourceRef;
  evidence: EvidenceRef;
  capturedAt: number;
}
export interface SavedEvidenceResolution {
  status: 'exact' | 'version-changed' | 'missing' | 'conflict' | 'unverified';
  currentEntryId: string | null;
  canOpenCurrent: boolean;
  reason: string;
  uniqueRelinkCandidate: StudioSourceRef | null;
}

export function isValidSavedEvidence(value: unknown): value is SavedEvidenceRef {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<SavedEvidenceRef>;
  return (
    typeof v.id === 'string' &&
    typeof v.capturedAt === 'number' &&
    Number.isFinite(v.capturedAt) &&
    !!v.source &&
    typeof v.source.entryId === 'string' &&
    typeof v.source.matchId === 'string' &&
    typeof v.source.fileName === 'string' &&
    typeof v.source.mapName === 'string' &&
    (v.source.demoSha256 === null || typeof v.source.demoSha256 === 'string') &&
    (v.source.builtWith === null || typeof v.source.builtWith === 'object') &&
    !!v.evidence &&
    typeof v.evidence.matchId === 'string' &&
    Number.isInteger(v.evidence.roundNumber) &&
    v.evidence.roundNumber > 0 &&
    typeof v.evidence.reason === 'string'
  );
}

export function sourceRefForEntry(entry: StudioDemoEntry): StudioSourceRef {
  return {
    entryId: entry.id,
    matchId: matchIdForEntry(entry),
    fileName: entry.fileName,
    mapName: entry.meta.mapName,
    demoSha256: entry.demoSha256?.toLowerCase() ?? null,
    builtWith: entry.builtWith ? { ...entry.builtWith } : null,
  };
}
export function captureSavedEvidence(
  entry: StudioDemoEntry,
  evidence: EvidenceRef,
): SavedEvidenceRef {
  if (!hasCurrentAnalysis(entry)) throw new Error('重建分析数据后可保存证据');
  return {
    id: crypto.randomUUID(),
    source: sourceRefForEntry(entry),
    evidence: structuredClone(evidence),
    capturedAt: Date.now(),
  };
}
export function resolveSavedEvidence(
  ref: SavedEvidenceRef,
  entries: StudioDemoEntry[],
): SavedEvidenceResolution {
  const source = ref.source;
  const entry = entries.find((item) => item.id === source.entryId);
  const result = (
    status: SavedEvidenceResolution['status'],
    reason: string,
    currentEntryId: string | null = null,
    uniqueRelinkCandidate: StudioSourceRef | null = null,
  ): SavedEvidenceResolution => ({
    status,
    reason,
    currentEntryId,
    canOpenCurrent: status === 'exact' || status === 'version-changed' || status === 'unverified',
    uniqueRelinkCandidate,
  });
  if (!entry) {
    const candidates = source.demoSha256
      ? entries.filter(
          (item) =>
            hasCurrentAnalysis(item) &&
            item.demoSha256?.toLowerCase() === source.demoSha256!.toLowerCase(),
        )
      : [];
    return result(
      'missing',
      '原比赛已不存在',
      null,
      candidates.length === 1 ? sourceRefForEntry(candidates[0]) : null,
    );
  }
  if (entry.analysisRestriction) return result('conflict', '本场仅支持回放，请重新导出后复核证据');
  if (!hasCurrentAnalysis(entry))
    return { ...result('version-changed', '重建分析数据后复核证据'), canOpenCurrent: false };
  const current = sourceRefForEntry(entry);
  if (
    current.matchId !== source.matchId ||
    ref.evidence.matchId !== source.matchId ||
    (current.demoSha256 &&
      source.demoSha256 &&
      current.demoSha256 !== source.demoSha256.toLowerCase())
  )
    return result('conflict', '来源身份冲突，不能自动打开');
  if (
    !current.demoSha256 ||
    !source.demoSha256 ||
    !current.builtWith?.formatVersion ||
    !current.builtWith.factsRevision ||
    !source.builtWith?.formatVersion ||
    !source.builtWith.factsRevision
  )
    return result('unverified', '来源版本未知；可查看当前数据', entry.id);
  if (
    current.builtWith.formatVersion !== source.builtWith.formatVersion ||
    current.builtWith.factsRevision !== source.builtWith.factsRevision
  )
    return result('version-changed', '分析版本已变化；可查看当前数据', entry.id);
  return result('exact', '来源和已知版本一致', entry.id);
}

/** Rebind one explicitly selected reference only if it is still the unique verified candidate. */
export function relinkSavedEvidence(
  ref: SavedEvidenceRef,
  candidate: StudioSourceRef,
  entries: StudioDemoEntry[],
): SavedEvidenceRef | null {
  const current = resolveSavedEvidence(ref, entries).uniqueRelinkCandidate;
  if (!current || current.entryId !== candidate.entryId || current.matchId !== candidate.matchId)
    return null;
  return { ...ref, source: current, evidence: { ...ref.evidence, matchId: current.matchId } };
}
