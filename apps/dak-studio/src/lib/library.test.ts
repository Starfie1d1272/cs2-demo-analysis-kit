import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { getFactsStore } from "./facts-store";
import { importDemoFile, isFactsStale, listDemoEntries, rebuildFactsFromZip, removeDemo, saveDemoEntry, updateDemoSourcePath, updateDemoTags } from "./library";
import { matchIdForEntry } from "./demo-entry";
import { ANALYSIS_MANIFEST, currentBuiltWith } from "./analysis-manifest";

const samplePath = fileURLToPath(
  new URL("../../../../fixtures/input/sample-2026-05-17_de_ancient_Team_Spirit_13-10_Team_Falcons.zip", import.meta.url)
);
const sampleBytes = readFile(samplePath);
const sourceFormatVersion = "cs2-demo-format/3.0";
const previousFactsRevision = "storage:7|mapIntelligence:6|playerInsights:2|tactical:9|tournament:cs2-demo-analysis-kit/1.0.5";
const sampleName = "sample-2026-05-17_de_ancient_Team_Spirit_13-10_Team_Falcons.zip";

async function sampleFile(): Promise<File> {
  return new File([await sampleBytes], sampleName, { type: "application/zip" });
}

describe("Demo import / rebuild lifecycle", () => {
  it("preserves metadata, manifest and fact identity through reimport, rebuild and deletion", async () => {
    const first = await importDemoFile(await sampleFile(), {
      tags: ["initial"], sourceDemPath: "/demos/source.dem", matchDate: "2026-09-01"
    });
    const id = first.entry.id;
    const matchId = matchIdForEntry(first.entry);
    const factsStore = getFactsStore();
    try {
      expect(first.entry.builtWith?.factsRevision).toBe(ANALYSIS_MANIFEST.factsRevision);
      expect(first.entry.builtWith?.formatVersion).toBe(sourceFormatVersion);
      expect(isFactsStale(first.entry)).toBe(false);
      expect(first.entry.builtWith?.statsSdkVersion).toBe(ANALYSIS_MANIFEST.statsSdkVersion);

      await updateDemoTags(id, ["edited"]);
      await updateDemoSourcePath(id, "/demos/edited.dem");
      // A previously persisted entry can have the current semantic revision but unknown SDK provenance.
      const { statsSdkVersion: _oldSdk, ...legacyBuiltWith } = first.entry.builtWith!;
      const legacyEntry = (await listDemoEntries()).find(entry => entry.id === id)!;
      await saveDemoEntry({ ...legacyEntry, builtWith: legacyBuiltWith });
      const duplicate = await importDemoFile(await sampleFile(), { tags: ["incoming"] });
      expect(duplicate.entry.builtWith).toEqual(legacyBuiltWith);
      expect(isFactsStale(duplicate.entry)).toBe(false);
      expect(duplicate.duplicate).toBe(true);
      expect(duplicate.entry.id).toBe(id);
      expect(duplicate.entry.tags).toEqual(expect.arrayContaining(["edited", "incoming"]));
      expect(duplicate.entry.sourceDemPath).toBe("/demos/edited.dem");

      const previousEntry = {
        ...duplicate.entry,
        builtWith: {
          formatVersion: ANALYSIS_MANIFEST.preferredFormatVersion,
          factsRevision: previousFactsRevision,
        },
      };
      await saveDemoEntry(previousEntry);
      expect(isFactsStale(previousEntry)).toBe(true);
      const reimported = await importDemoFile(await sampleFile(), { tags: ["reimport"] });
      expect(reimported.duplicate).toBe(true);
      expect(reimported.entry.id).toBe(id);
      expect(reimported.entry.sourceDemPath).toBe("/demos/edited.dem");
      expect(reimported.entry.meta.matchDate).toBe("2026-09-01");
      expect(reimported.entry.builtWith).toEqual(currentBuiltWith(sourceFormatVersion));
      expect(isFactsStale(reimported.entry)).toBe(false);
      expect(await factsStore.getRrSignalRows({ matchIds: [matchId] })).not.toHaveLength(0);
      expect(await factsStore.getPlayerPositionRounds({ matchIds: [matchId] })).not.toHaveLength(0);
      expect(await factsStore.getTeamShapeRounds({ matchIds: [matchId] })).not.toHaveLength(0);
      expect(await factsStore.getCtRotationRounds({ matchIds: [matchId] })).not.toHaveLength(0);
      expect(await factsStore.getTacticalRounds({ matchIds: [matchId] })).not.toHaveLength(0);

      await saveDemoEntry(previousEntry);
      await factsStore.deleteMatchFacts(matchId);
      const rebuilt = await rebuildFactsFromZip(id);
      expect(rebuilt?.id).toBe(id);
      expect(rebuilt?.builtWith).toEqual(currentBuiltWith(sourceFormatVersion));
      expect(await factsStore.getRrSignalRows({ matchIds: [matchId] })).not.toHaveLength(0);
      expect(await factsStore.getCtRotationRounds({ matchIds: [matchId] })).not.toHaveLength(0);
      expect((await listDemoEntries()).find(entry => entry.id === id)?.builtWith)
        .toEqual(rebuilt?.builtWith);

      await removeDemo(id);
      const afterDelete = await importDemoFile(await sampleFile());
      expect(afterDelete.duplicate).toBe(false);
      await removeDemo(afterDelete.entry.id);
    } finally {
      await removeDemo(id);
    }
  });
});
