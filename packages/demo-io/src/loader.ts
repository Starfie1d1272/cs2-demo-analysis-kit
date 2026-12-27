import {
  DemoReadError,
  openDemoPackage,
  type ConsumerManifest,
  type DemoFileKey,
  type DemoFiles,
} from 'cs2-demo-format/parser';
import type { DemoModel } from 'cs2-demo-format/model';
import { jsonParseFailureCause } from './json-diagnostics.js';
import { invalidPlayerReference, type DemoPackage, type ReplaySource } from '@cs2dak/contract';

export type DemoManifest = ConsumerManifest;
export type DemoPackageLoadProfile = 'full' | 'evidence';

/** Runtime observation only; never part of DemoPackage or deterministic evidence. */
export interface OptionalInputDiagnostic {
  code:
    | 'OPTIONAL_INPUT_MISSING'
    | 'OPTIONAL_INPUT_SKIPPED'
    | 'OPTIONAL_INPUT_INVALID'
    | 'OPTIONAL_INPUT_READ_FAILED';
  stage: string;
  message: string;
  cause?: unknown;
}

export interface DemoPackageLoadOptions {
  /** The consumer sanitizes causes before logging; observer failures cannot affect parsing. */
  onDiagnostic?: (diagnostic: OptionalInputDiagnostic) => void;
  /**
   * `full` preserves the normal workspace/replay package. `evidence` reads
   * only the manifest and fact files consumed by an evidence-oriented
   * matcher/producer; optional replay, shots, and duels are not read.
   */
  profile?: DemoPackageLoadProfile;
}

async function open(bytes: ArrayBuffer | Uint8Array) {
  try {
    return await openDemoPackage(bytes);
  } catch (error) {
    if (error instanceof DemoReadError) {
      if (error.phase === 'missing')
        throw new Error(`Missing ${error.key} in demo package`, { cause: error });
      if (error.key === 'manifest' && error.phase === 'validate') {
        throw new Error('不支持的包版本或 manifest 无效，请检查 cs2-demo-format/3.x 导出包', {
          cause: error,
        });
      }
    }
    throw error;
  }
}

export async function loadDemoManifestFromZip(
  bytes: ArrayBuffer | Uint8Array,
): Promise<DemoManifest> {
  return (await open(bytes)).manifest;
}

const replayFacts = [
  'match',
  'players',
  'rounds',
  'playerEconomies',
  'kills',
  'damages',
  'bombs',
  'grenades',
] as const;
const optionalReplay = ['shots', 'replay', 'weapons'] as const;
const optionalFull = ['shots', 'replay', 'duels', 'weapons'] as const;

export async function loadDemoPackageFromZip(
  bytes: ArrayBuffer | Uint8Array,
  options: DemoPackageLoadOptions = {},
): Promise<DemoPackage> {
  const reader = await open(bytes);
  const model = await reader.readModel([
    ...replayFacts,
    'playerStats',
    'blinds',
    'clutches',
    ...(options.profile === 'evidence' ? [] : optionalFull),
  ]);
  const pkg: DemoPackage = {
    ...readReplayFacts(model),
    playerStats: requireStream(model, 'playerStats'),
    blinds: requireStream(model, 'blinds'),
    clutches: requireStream(model, 'clutches'),
  };
  readOptional(model, pkg, options, optionalFull);
  return pkg;
}

/** Select only streams needed for replay. cs2df validates and decodes each selected file. */
export async function loadReplaySourceFromZip(
  bytes: ArrayBuffer | Uint8Array,
  options: Pick<DemoPackageLoadOptions, 'onDiagnostic'> = {},
): Promise<ReplaySource> {
  const model = await (await open(bytes)).readModel([...replayFacts, ...optionalReplay]);
  const pkg = readReplayFacts(model);
  readOptional(model, pkg, options, optionalReplay);
  return pkg;
}

function requireStream<K extends DemoFileKey>(model: DemoModel, key: K): DemoFiles[K] {
  const stream = model.stream(key);
  if (stream.state === 'loaded') return stream.value;
  throw stream.error ?? new DemoReadError(key, 'missing');
}

function readReplayFacts(model: DemoModel): ReplaySource {
  return {
    manifest: model.manifest,
    match: requireStream(model, 'match'),
    players: requireStream(model, 'players'),
    rounds: requireStream(model, 'rounds'),
    playerEconomies: requireStream(model, 'playerEconomies'),
    kills: requireStream(model, 'kills'),
    damages: requireStream(model, 'damages'),
    bombs: requireStream(model, 'bombs'),
    grenades: requireStream(model, 'grenades'),
  };
}

function readOptional(
  model: DemoModel,
  pkg: ReplaySource,
  options: DemoPackageLoadOptions,
  keys: readonly ('shots' | 'replay' | 'duels' | 'weapons')[],
) {
  for (const key of keys) {
    function emit(
      code: OptionalInputDiagnostic['code'],
      phase: string,
      message: string,
      cause?: unknown,
    ) {
      try {
        options.onDiagnostic?.({
          code,
          stage: `package.optional.${key}.${phase}`,
          message,
          ...(cause === undefined ? {} : { cause }),
        });
      } catch {
        /* A diagnostic sink cannot invalidate required facts. */
      }
    }
    if (options.profile === 'evidence') {
      emit(
        'OPTIONAL_INPUT_SKIPPED',
        'skip',
        'Evidence profile intentionally skips this optional stream',
      );
      continue;
    }
    const stream = model.stream(key);
    if (stream.state === 'loaded') {
      if (invalidPlayerReference({ [key]: stream.value }, pkg.players.length))
        emit('OPTIONAL_INPUT_INVALID', 'validate', 'Invalid player index');
      else Object.assign(pkg, { [key]: stream.value });
    } else if (stream.state === 'missing') {
      emit('OPTIONAL_INPUT_MISSING', 'read', 'Optional stream is absent');
    } else {
      const error = stream.error;
      if (!(error instanceof DemoReadError)) throw error;
      if (error.phase === 'read')
        emit(
          'OPTIONAL_INPUT_READ_FAILED',
          'read',
          'Optional stream could not be read',
          error.cause,
        );
      else if (error.phase === 'parse')
        emit(
          'OPTIONAL_INPUT_INVALID',
          'parse',
          'Optional stream contains invalid JSON',
          jsonParseFailureCause(error.cause),
        );
      else emit('OPTIONAL_INPUT_INVALID', 'validate', 'Optional stream failed validation');
    }
  }
}
