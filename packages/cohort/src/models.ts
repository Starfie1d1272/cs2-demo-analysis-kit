import { z } from 'zod';
import {
  accountContextAvailabilitySchema,
  rrIndicatorsSchema,
  type PrismResult,
} from '@cs2dak/rating';

const teamKeySchema = z.enum(['teamA', 'teamB']);
export type CohortTeamKey = z.infer<typeof teamKeySchema>;

/** Frozen weapon input used by cohort aggregation. */
export const cohortWeaponKillRowSchema = z.object({
  weapon: z.string(),
  kills: z.number().int().nonnegative(),
  headshotKills: z.number().int().nonnegative(),
  tradeKills: z.number().int().nonnegative(),
  noScopeKills: z.number().int().nonnegative(),
  throughSmokeKills: z.number().int().nonnegative(),
  wallbangKills: z.number().int().nonnegative(),
  penetratedObjects: z.number().int().nonnegative(),
});

export const cohortWeaponHighlightFactsSchema = z.object({
  steamId64: z.string(),
  totalKills: z.number().int().nonnegative(),
  weapons: z.array(cohortWeaponKillRowSchema),
  highlights: z.object({
    wallbangKills: z.number().int().nonnegative().nullable(),
    noScopeKills: z.number().int().nonnegative().nullable(),
    throughSmokeKills: z.number().int().nonnegative().nullable(),
    collateralKills: z.number().int().nonnegative().nullable(),
  }),
});

export type CohortWeaponHighlightFacts = z.infer<typeof cohortWeaponHighlightFactsSchema>;

export const seasonPlayerRowSchema = z.object({
  playerKey: z.string(),
  steamIds: z.array(z.string()),
  primarySteamId64: z.string(),
  externalUserId: z.string().nullable(),
  name: z.string(),
  teamKeys: z.array(teamKeySchema),
  mapCount: z.number().int().positive(),
  rrV1: z.number().nonnegative(),
  rrV1Percentile: z.number().min(0).max(100),
  indicators: rrIndicatorsSchema,
  weaponHighlights: cohortWeaponHighlightFactsSchema,
  accountRR: z.number().nonnegative(),
  accountRRRaw: z.number(),
  accountBreakdown: z.object({
    combat: z.number(),
    trade: z.number(),
    mapControl: z.number(),
    clutch: z.number(),
    objective: z.number(),
    utility: z.number(),
  }),
  accountContextStatus: z.object({
    buyDelta: accountContextAvailabilitySchema,
    manState: accountContextAvailabilitySchema,
  }),
  prism: z.custom<PrismResult>().nullable(),
  confidence: z.number().min(0).max(1),
  perMatch: z.array(
    z.object({
      matchId: z.string(),
      steamId64: z.string(),
      accountRR: z.number().nonnegative(),
      rrV1: z.number().nonnegative(),
    }),
  ),
});

const sourceVersion = z.string().regex(/^cs2-demo-format\/3\.\d+$/);
const matchSource = z.object({ matchId: z.string(), sourceDemoHash: z.string().nullable() });
const cohortFields = {
  matchCount: z.number().int().nonnegative(),
  players: z.array(seasonPlayerRowSchema),
  weightsVersion: z.string(),
};
const current = z.literal('cs2-demo-analysis-kit/cohort-2.0');
const legacy = z.literal('cs2-demo-analysis-kit/cohort-1.0');
export const seasonCohortBundleSchema = z
  .discriminatedUnion('version', [
    z.object({
      ...cohortFields,
      version: current,
      provenance: z.object({
        cohortVersion: current,
        sourceSchemaVersions: z.array(sourceVersion),
        matches: z.array(matchSource.extend({ sourceSchemaVersion: sourceVersion.nullable() })),
      }),
    }),
    z.object({
      ...cohortFields,
      version: legacy,
      provenance: z.object({
        cohortVersion: legacy,
        sourceSchemaVersion: sourceVersion,
        matches: z.array(matchSource),
      }),
    }),
  ])
  .transform((bundle) => {
    if (bundle.version === 'cs2-demo-analysis-kit/cohort-2.0') return bundle;
    // v1 stored a single package-wide claim, often hardcoded. Never assign it to individual matches.
    return {
      ...bundle,
      version: current.value,
      provenance: {
        cohortVersion: current.value,
        sourceSchemaVersions: [bundle.provenance.sourceSchemaVersion],
        matches: bundle.provenance.matches.map((m) => ({ ...m, sourceSchemaVersion: null })),
      },
    };
  });

export type SeasonPlayerRow = z.infer<typeof seasonPlayerRowSchema>;
export type SeasonCohortBundle = z.infer<typeof seasonCohortBundleSchema>;
