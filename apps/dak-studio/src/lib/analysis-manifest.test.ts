import { describe, expect, it } from "vitest";
import {
  ANALYSIS_MANIFEST,
  currentBuiltWith,
  isAnalysisStale,
} from "./analysis-manifest";

describe("analysis manifest format compatibility", () => {
  it("supports both v3.0 and v3.1 while preferring v3.1 for new imports", () => {
    expect(ANALYSIS_MANIFEST.supportedFormatVersions).toEqual([
      "cs2-demo-format/3.0",
      "cs2-demo-format/3.1",
    ]);
    expect(ANALYSIS_MANIFEST.preferredFormatVersion).toBe("cs2-demo-format/3.1");
    expect(currentBuiltWith().formatVersion).toBe(
      ANALYSIS_MANIFEST.preferredFormatVersion,
    );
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
        factsRevision: "storage:old",
      }),
    ).toBe(true);
    expect(isAnalysisStale(null)).toBe(true);
  });
});
