import { describe, expect, it } from "vitest";
import {
  ANALYSIS_MANIFEST,
  currentBuiltWith,
  isAnalysisStale,
} from "./analysis-manifest";

describe("analysis manifest format compatibility", () => {
  it("lists known 3.x versions and prefers 3.2 for export", () => {
    expect(ANALYSIS_MANIFEST.supportedFormatVersions).toEqual([
      "cs2-demo-format/3.0",
      "cs2-demo-format/3.1",
      "cs2-demo-format/3.2",
    ]);
    expect(ANALYSIS_MANIFEST.preferredFormatVersion).toBe("cs2-demo-format/3.2");
    for (const source of ANALYSIS_MANIFEST.supportedFormatVersions) {
      expect(currentBuiltWith(source).formatVersion).toBe(source);
    }
  });

  it("keeps staleness tied to factsRevision for both supported formats", () => {
    for (const formatVersion of ANALYSIS_MANIFEST.supportedFormatVersions) {
      expect(
        isAnalysisStale({
          formatVersion,
          factsRevision: ANALYSIS_MANIFEST.factsRevision,
        }),
      ).toBe(false);
    }
    expect(
      isAnalysisStale({
        formatVersion: ANALYSIS_MANIFEST.preferredFormatVersion,
        factsRevision: "storage:7|mapIntelligence:6|playerInsights:2|tactical:9|tournament:cs2-demo-analysis-kit/1.0.5",
      }),
    ).toBe(true);
    expect(isAnalysisStale(null)).toBe(true);
  });
});
