import { expect, it } from 'vitest';
import { seasonCohortBundleSchema } from './models.js';

it('migrates legacy cohort provenance without fabricating per-match versions', () => {
  const version = 'cs2-demo-analysis-kit/cohort-1.0';
  const old = {
    version, players: [], weightsVersion: 'legacy', matchCount: 1,
    provenance: {
      cohortVersion: version, sourceSchemaVersion: 'cs2-demo-format/3.0',
      matches: [{ matchId: 'a', sourceDemoHash: null }],
    },
  };
  const migrated = seasonCohortBundleSchema.parse(old);
  expect(migrated.provenance.sourceSchemaVersions).toEqual(['cs2-demo-format/3.0']);
  expect(migrated.provenance.matches[0]?.sourceSchemaVersion).toBeNull();
  expect(seasonCohortBundleSchema.parse(migrated)).toEqual(migrated);
});
