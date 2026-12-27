import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { expect, it } from 'vitest';
import { buildWorkspaceReplay } from '@cs2dak/analytics';
import { EMPTY_ANALYSIS_CORPUS, resolveAnalysisCorpus } from './analysis-context';
import { getFactsStore } from './facts-store';
import { getDerivedCacheStore } from './derived-cache';
import { assertCurrentFacts, assertStoredFacts } from './facts-readiness';
import { assertExportReady, getAnalysisDataGeneration } from './queries/query-cache';
import { deriveCapabilityAvailability, loadCapabilityAvailabilityInputs } from './capability-availability';
import { getDemoPackage, importDemoFile, isFactsStale, listDemoEntries, rebuildFactsFromZip, removeDemo, saveDemoEntry } from './library';
import { matchIdForEntry } from './demo-entry';
import { captureSavedEvidence, resolveSavedEvidence } from './saved-evidence';
import { getStorage } from './storage';

it('retains an unsafe source for replay, restores analysis on same-Demo replacement, and removes legacy facts on rebuild', async () => {
  const valid = await readFile(new URL('../../../../fixtures/input/cologne-major-2026-stage3-smoke-de_nuke.zip', import.meta.url));
  // Reproduce the historical cross-round result defect without committing another binary fixture.
  const zip = await JSZip.loadAsync(valid);
  const rounds = JSON.parse(await zip.file('rounds.json')!.async('string'));
  rounds[0].endTick = rounds[1].startTick + 1;
  zip.file('rounds.json', JSON.stringify(rounds));
  const bad = await zip.generateAsync({ type: 'arraybuffer' });
  const first = await importDemoFile(new File([bad], 'restricted.zip'));
  const id = first.entry.id;
  const matchId = matchIdForEntry(first.entry);
  const facts = getFactsStore();
  const blobs = getStorage().blobs('demos');
  try {
    expect(first.entry.analysisRestriction?.map(issue => issue.code)).toContain('rounds.result_after_next_start');
    expect((await listDemoEntries()).find(entry => entry.id === id)?.analysisRestriction).toEqual(first.entry.analysisRestriction);
    expect(first.entry.meta.teamAScore).toBeNull();
    expect(first.entry.meta.teamBScore).toBeNull();
    expect(isFactsStale(first.entry)).toBe(false);
    expect(await blobs.get(id)).toEqual(bad);
    expect(resolveAnalysisCorpus([first.entry], EMPTY_ANALYSIS_CORPUS)).toEqual([]);
    expect(await facts.getLineups({ matchIds: [matchId] })).toEqual([]);
    const replay = buildWorkspaceReplay(await getDemoPackage(id));
    expect(replay.available).toBe(true);
    expect(replay.rounds).toHaveLength(rounds.length);
    await expect(assertStoredFacts([first.entry])).rejects.toThrow();

    const restored = await importDemoFile(new File([Uint8Array.from(valid)], 'corrected.zip'));
    expect(restored.duplicate).toBe(false);
    expect(restored.entry.id).toBe(id);
    expect(restored.entry.demoSha256).toBe(first.entry.demoSha256);
    expect(restored.entry.analysisRestriction).toBeUndefined();
    expect(restored.entry.meta.teamAScore).not.toBeNull();
    expect(resolveAnalysisCorpus([restored.entry], EMPTY_ANALYSIS_CORPUS)).toEqual([restored.entry]);
    expect(await facts.getLineups({ matchIds: [matchId] })).not.toHaveLength(0);
    expect(await getDerivedCacheStore().getTournament({ matchIds: [matchId] })).not.toHaveLength(0);
    const evidence = captureSavedEvidence(restored.entry, { matchId, roundNumber: 1, reason: 'review' });

    // A pre-upgrade entry may already have derived data for the bad ZIP.
    await blobs.put(id, bad);
    const oldBuiltWith = { ...restored.entry.builtWith!, factsRevision: restored.entry.builtWith!.factsRevision.replace('tournament:cs2-demo-analysis-kit/1.0.6', 'tournament:cs2-demo-analysis-kit/1.0.5') };
    expect(oldBuiltWith.factsRevision).not.toBe(restored.entry.builtWith!.factsRevision);
    const legacy = { ...restored.entry, builtWith: oldBuiltWith };
    await saveDemoEntry(legacy);
    expect(isFactsStale(legacy)).toBe(true);
    const listed = (await listDemoEntries()).find(entry => entry.id === id)!;
    expect(listed.meta.teamAScore).toBeNull();
    expect(listed.meta.teamBScore).toBeNull();
    expect(() => assertCurrentFacts([listed])).toThrow();
    await expect(assertStoredFacts([listed])).rejects.toThrow();
    await expect(assertExportReady([id], getAnalysisDataGeneration())).rejects.toThrow();
    const inputs = await loadCapabilityAvailabilityInputs([listed], 'season');
    expect(inputs.get(id)?.facts.season).toBe(false);
    expect(deriveCapabilityAvailability([listed], 'control', inputs).eligibleMatches).toBe(0);
    const legacyEvidence = { ...evidence, source: { ...evidence.source, builtWith: oldBuiltWith } };
    expect(resolveSavedEvidence(legacyEvidence, [listed])).toMatchObject({ status: 'version-changed', canOpenCurrent: false });
    expect(() => captureSavedEvidence(listed, evidence.evidence)).toThrow();
    expect(resolveSavedEvidence({ ...legacyEvidence, source: { ...legacyEvidence.source, entryId: 'missing' } }, [listed]).uniqueRelinkCandidate).toBeNull();
    const rebuilt = await rebuildFactsFromZip(id);
    expect(rebuilt?.analysisRestriction).toBeDefined();
    expect(rebuilt?.meta.teamAScore).toBeNull();
    expect(isFactsStale(rebuilt!)).toBe(false);
    expect(await facts.getLineups({ matchIds: [matchId] })).toEqual([]);
    expect(await facts.getRrSignalRows({ matchIds: [matchId] })).toEqual([]);
    expect(await getDerivedCacheStore().getTournament({ matchIds: [matchId] })).toEqual([]);
    expect(await blobs.get(id)).toEqual(bad);
    expect(resolveSavedEvidence(evidence, [rebuilt!]).canOpenCurrent).toBe(false);
    expect(buildWorkspaceReplay(await getDemoPackage(id)).available).toBe(true);
  } finally {
    await removeDemo(id);
  }
});
