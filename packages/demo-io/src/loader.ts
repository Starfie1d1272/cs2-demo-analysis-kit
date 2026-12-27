import { DemoReadError, openDemoPackage, type ConsumerManifest } from 'cs2-demo-format/parser';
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

export async function loadDemoPackageFromZip(
  bytes: ArrayBuffer | Uint8Array,
  options: DemoPackageLoadOptions = {},
): Promise<DemoPackage> {
  const reader = await open(bytes);
  const pkg: DemoPackage = {
    ...(await readReplayFacts(reader)),
    playerStats: await reader.read('playerStats'),
    blinds: await reader.read('blinds'),
    clutches: await reader.read('clutches'),
  };
  await readOptional(reader, pkg, options, ['shots', 'replay', 'duels', 'weapons']);
  return pkg;
}

/** Select only streams needed for replay. cs2df validates and decodes each selected file. */
export async function loadReplaySourceFromZip(
  bytes: ArrayBuffer | Uint8Array,
  options: Pick<DemoPackageLoadOptions, 'onDiagnostic'> = {},
): Promise<ReplaySource> {
  const reader = await open(bytes);
  const pkg = await readReplayFacts(reader);
  await readOptional(reader, pkg, { onDiagnostic: options.onDiagnostic }, [
    'shots',
    'replay',
    'weapons',
  ]);
  return pkg;
}

type Reader = Awaited<ReturnType<typeof open>>;

async function readReplayFacts(reader: Reader): Promise<ReplaySource> {
  return {
    manifest: reader.manifest,
    match: await reader.read('match'),
    players: await reader.read('players'),
    rounds: await reader.read('rounds'),
    playerEconomies: await reader.read('playerEconomies'),
    kills: await reader.read('kills'),
    damages: await reader.read('damages'),
    bombs: await reader.read('bombs'),
    grenades: await reader.read('grenades'),
  };
}

async function readOptional(
  reader: Reader,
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
    } else if (reader.status(key) === 'missing') {
      emit('OPTIONAL_INPUT_MISSING', 'read', 'Optional stream is absent');
    } else {
      try {
        const stream = { [key]: await reader.read(key) };
        if (invalidPlayerReference(stream, pkg.players.length)) {
          emit('OPTIONAL_INPUT_INVALID', 'validate', 'Invalid player index');
          continue;
        }
        Object.assign(pkg, stream);
      } catch (error) {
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
}
