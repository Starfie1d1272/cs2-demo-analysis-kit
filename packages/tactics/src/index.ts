export * from './models/map-intelligence.js';
export * from './models/map-role.js';
export * from './models/radar-field.js';
export * from './models/trails.js';
export * from './spatial/index.js';
export * from './tactics/index.js';
export * from './map-intelligence/index.js';
export * from './radar-field.js';
export * from './patterns.js';
export * from './tactical-clusters.js';
export * from './map-role-evidence.js';
export * from './t-role-research-projection.js';

export {
  buildDuelsSignals,
  deriveDuels,
  deriveOpeningDuels,
  type DuelClassification,
  type DuelEvidenceTicks,
  type DuelHpBucket,
  type DuelRecord,
  type DuelSignals,
  type DuelSignalsOptions,
  type TtkDistribution,
} from './duels.js';
export {
  buildMechanicsSignals,
  counterStrafeThresholdForWeapon,
  derivePlayerMechanics,
  type BurstLengthBuckets,
  type MechanicsMetricSet,
  type MechanicsSignals,
  type MechanicsSignalsOptions,
  type MedianSample,
  type PlayerMechanicsFact,
  type PreaimSample,
  type RateSample,
  type WeaponCounterStrafeThreshold,
} from './mechanics.js';

export {
  extractMatchLineupObservations,
  type MatchLineupObservations,
} from './lineup-observations.js';
