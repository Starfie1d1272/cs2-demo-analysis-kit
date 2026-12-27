import { z } from 'zod';
import { consumerManifestSchema, parseDemoFile, type DemoFileKey } from 'cs2-demo-format/consumer';

// Non-ZIP input follows exactly the same per-file validation as openDemoPackage.
// Convert exceptions to Zod issues so callers can keep using safeParse.
function file<K extends DemoFileKey>(key: K) {
  return z.unknown().transform((value, ctx) => {
    try {
      return parseDemoFile(key, value);
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        message: error instanceof Error ? error.message : `Invalid ${key}`,
      });
      return z.NEVER;
    }
  });
}
const packageFiles = z.object({
  manifest: consumerManifestSchema,
  match: file('match'),
  players: file('players'),
  rounds: file('rounds'),
  playerEconomies: file('playerEconomies'),
  playerStats: file('playerStats'),
  kills: file('kills'),
  damages: file('damages'),
  blinds: file('blinds'),
  bombs: file('bombs'),
  grenades: file('grenades'),
  clutches: file('clutches'),
  shots: file('shots').optional(),
  replay: file('replay').optional(),
  duels: file('duels').optional(),
  weapons: file('weapons').optional(),
});
export type DemoPackage = z.infer<typeof packageFiles>;

/** Files consumed by the single-round replay producer. No placeholder analysis streams. */
export type ReplaySource = Pick<
  DemoPackage,
  | 'manifest'
  | 'match'
  | 'players'
  | 'rounds'
  | 'playerEconomies'
  | 'kills'
  | 'damages'
  | 'bombs'
  | 'grenades'
  | 'shots'
  | 'replay'
  | 'weapons'
>;

// Column shape and dictionaries are local to a file. Player references become
// checkable only when an optional stream is joined to the roster.
export function invalidPlayerReference(
  streams: Pick<DemoPackage, 'replay' | 'duels' | 'shots' | 'weapons'>,
  count: number,
) {
  const invalid = (index: number | null) => index !== null && index >= count;
  const badPlayer = (track: { playerIndex: number }) => invalid(track.playerIndex);
  if (
    streams.replay?.rounds.some(
      (r) => r.players.some(badPlayer) || r.projectiles.some((p) => invalid(p.throwerIndex)),
    )
  )
    return 'replay';
  if (
    streams.duels?.windows.some(
      (w) =>
        w.players.some(badPlayer) ||
        w.anchors.some((a) => invalid(a.attackerIndex) || invalid(a.victimIndex)),
    )
  )
    return 'duels';
  if (streams.shots?.tracks.some(badPlayer)) return 'shots';
  if (streams.weapons?.some((w) => invalid(w.previousOwnerIndex))) return 'weapons';
  return null;
}

export const demoPackageSchema = packageFiles.superRefine((pkg, ctx) => {
  const key = invalidPlayerReference(pkg, pkg.players.length);
  if (key) ctx.addIssue({ code: 'custom', path: [key], message: 'Invalid player index' });
});
