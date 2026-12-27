import {
  decodePosture,
  decodeProjectile,
  decodeReplayFlags,
  decodeReplayTrack,
  decodeShotTrack,
  type PackageBomb,
  type ReplaySource,
  type Vec3,
} from '@cs2dak/contract';
import { deriveKillTrades } from './performance-facts.js';
import { createPlayerResolver } from './resolve.js';
import { selectRoundBombLifecycle } from './timeline.js';
import { groupBy } from './utils.js';

// A filename is not a source identity. Hashless local imports may share a name
// and roster. Keep their identities scoped to the input instance.
const localIds = new WeakMap<ReplaySource, string>();
function defaultId(pkg: ReplaySource) {
  const hash = pkg.manifest.demo.hash;
  if (hash) return `${pkg.match.mapName}:${hash}`;
  let id = localIds.get(pkg);
  if (!id) {
    id = `local:${crypto.randomUUID()}`;
    localIds.set(pkg, id);
  }
  return id;
}

const byRound = (row: { roundNumber: number }) => row.roundNumber;

/**
 * Index a validated single-map source. No round is decoded until requested,
 * and the context does not retain decoded rounds. Treat source columns as read-only.
 */
export function createReplaySource(pkg: ReplaySource, id?: string) {
  const { replay, shots, weapons } = pkg;
  if (!replay) return null;
  const sourceId = id ?? defaultId(pkg);
  if (!sourceId.trim()) throw new Error('Replay sourceId cannot be blank');
  const { mapName, tickrate } = pkg.match;
  if (
    mapName !== pkg.manifest.mapName ||
    tickrate !== pkg.manifest.tickrate ||
    tickrate !== replay.meta.tickrate
  )
    throw new Error('Replay map or tickrate mismatch');

  const roster = createPlayerResolver(pkg.players, pkg.rounds);
  const rounds = new Map(pkg.rounds.map((row) => [row.roundNumber, row]));
  const grids = new Map(replay.rounds.map((row) => [row.roundNumber, row]));
  if (grids.size !== replay.rounds.length || rounds.size !== pkg.rounds.length)
    throw new Error('Duplicate roundNumber in replay source');
  const sorted = [...pkg.rounds].sort((a, b) => a.startTick - b.startTick);
  const nextStart = new Map(sorted.map((row, i) => [row.roundNumber, sorted.at(i + 1)?.startTick]));
  const kills = groupBy(pkg.kills, byRound);
  const { tradeKills } = deriveKillTrades(pkg);
  const damages = groupBy(pkg.damages, byRound);
  const grenades = groupBy(pkg.grenades, byRound);
  const bombs = groupBy(pkg.bombs, byRound);
  const shotTracks = shots && groupBy(shots.tracks, byRound);
  const spans = weapons && groupBy(weapons, byRound);
  const economies = groupBy(pkg.playerEconomies, byRound);
  // In 3.0 the high bits were reserved, even when the exporter version says 3.1.
  const hasPosture =
    pkg.manifest.schemaVersion === 'cs2-demo-format/3.1' ||
    pkg.manifest.schemaVersion === 'cs2-demo-format/3.2';

  return {
    sourceId,
    mapName,
    tickrate,
    sampleRate: replay.meta.sampleRate,
    roundNumbers: [...grids.keys()],
    round(roundNumber: number) {
      const grid = grids.get(roundNumber);
      const row = rounds.get(roundNumber);
      if (!grid || !row) throw new RangeError(`Unknown replay round ${roundNumber}`);
      const { startTick, tickStep, frameCount } = grid;
      const targetEndTick = nextStart.get(roundNumber);
      const lastSample = startTick + Math.max(0, frameCount - 1) * tickStep;
      if (startTick < row.startTick || (targetEndTick != null && lastSample >= targetEndTick))
        throw new RangeError(`Replay grid crosses round ${roundNumber} boundary`);
      if (new Set(grid.players.map((p) => p.playerIndex)).size !== grid.players.length)
        throw new RangeError(`Duplicate playerIndex in replay round ${roundNumber}`);
      const officialEndTick = row.endTick;
      // Keep Studio's half-open boundary. Non-final rounds include the post-result tail.
      const stop = targetEndTick ?? officialEndTick;
      const bombEvents = [...(bombs.get(roundNumber) ?? [])].sort((a, b) => a.tick - b.tick);
      const lifecycle = selectRoundBombLifecycle(bombEvents);
      const loadouts = new Map(economies.get(roundNumber)?.map((e) => [e.playerIndex, e]));
      const players = grid.players.map((raw) => {
        const track = decodeReplayTrack(raw, replay, pkg.players);
        const { playerIndex, player } = track;
        const economy = loadouts.get(playerIndex);
        return {
          playerIndex,
          steamId64: player.steamId64,
          name: player.name,
          crosshairCode: player.crosshairCode ?? null,
          teamKey: player.teamKey,
          side: roster.sideOf(playerIndex, roundNumber),
          loadout: economy
            ? {
                primaryWeapon: economy.primaryWeapon,
                secondaryWeapon: economy.secondaryWeapon,
                grenadeCount: economy.grenadeCount,
                grenades: economy.grenades,
                hasHelmet: economy.hasHelmet,
              }
            : null,
          frames: track.flags.map((bits, i) => {
            const flags = decodeReplayFlags(bits);
            const observed = hasPosture && flags.alive;
            return {
              tick: startTick + i * tickStep,
              x: track.x[i],
              y: track.y[i],
              z: track.z[i],
              yaw: track.yaw[i],
              pitch: track.pitch[i],
              hp: track.hp[i],
              armor: track.armor[i],
              money: track.money[i],
              equipValue: track.equipValue[i],
              weapon: track.weapon[i],
              grenades: track.grenades.at(i) ?? null,
              flashed: track.flash[i] > 0,
              flashRemainingSeconds: track.flash[i] / 10,
              alive: flags.alive,
              hasBomb: flags.hasBomb,
              hasDefuseKit: flags.hasDefuseKit,
              hasHelmet: observed ? flags.hasHelmet : null,
              isScoped: observed ? flags.isScoped : null,
              isWalking: observed ? flags.isWalking : null,
              isAirborne: observed ? flags.isAirborne : null,
              isDucking: observed ? flags.isDucking : null,
              isInReload: observed ? flags.isInReload : null,
              ammo: flags.alive ? (track.ammo?.[i] ?? null) : null,
            };
          }),
        };
      });

      return {
        sourceId,
        mapName,
        tickrate,
        roundNumber,
        startTick,
        tickStep,
        frameCount,
        freezeEndTick: row.freezeEndTick,
        officialEndTick,
        targetEndTick,
        players,
        kills: (kills.get(roundNumber) ?? []).map((kill, index) => {
          const killer = roster.byIndexOrNull(kill.killerIndex);
          const victim = roster.byIndex(kill.victimIndex);
          return {
            id: `kf-${roundNumber}-${kill.tick}-${index}`,
            tick: kill.tick,
            killerName: killer?.name ?? null,
            killerTeamKey: killer?.teamKey ?? null,
            victimName: victim.name,
            weapon: kill.weapon,
            headshot: kill.headshot,
            throughSmoke: kill.throughSmoke,
            noScope: kill.noScope,
            flashAssist: kill.flashAssist,
            tradeKill: tradeKills.has(kill),
            wallbang: kill.penetratedObjects > 0,
            killerBlinded: kill.killerBlinded ?? null,
            killerX: kill.killerPosition?.x ?? null,
            killerY: kill.killerPosition?.y ?? null,
            killerZ: kill.killerPosition?.z ?? null,
            victimX: kill.victimPosition.x,
            victimY: kill.victimPosition.y,
            victimZ: kill.victimPosition.z,
          };
        }),
        shots: shots
          ? (shotTracks?.get(roundNumber) ?? []).flatMap((raw) => {
              const track = decodeShotTrack(raw, shots, pkg.players);
              return track.tick
                .map((tick, i) => ({
                  tick,
                  playerSteamId64: track.player.steamId64,
                  weapon: track.weapon[i],
                  ammo: track.ammo?.[i] ?? null,
                  posture: decodePosture(track.flags?.[i]),
                }))
                .filter((shot) => shot.tick > 0);
            })
          : null,
        damages: (damages.get(roundNumber) ?? [])
          .filter((d) => d.healthDamage > 0)
          .map((d) => {
            const attacker = roster.byIndexOrNull(d.attackerIndex);
            const victim = roster.byIndex(d.victimIndex);
            return {
              tick: d.tick,
              victimSteamId64: victim.steamId64,
              attackerSteamId64: attacker?.steamId64 ?? null,
              // cs2df already caps healthDamage. Raw damage includes overkill.
              healthDamage: d.healthDamage,
              enemy: attacker ? attacker.teamKey !== victim.teamKey : null,
              attackerPosition: d.attackerPosition,
              victimPosition: d.victimPosition,
            };
          }),
        grenades: (grenades.get(roundNumber) ?? []).map((g) => ({
          grenade: g.grenade,
          grenadeId: g.grenadeId,
          throwerIndex: g.throwerIndex,
          throwerSide: roster.sideOf(g.throwerIndex, roundNumber),
          throwTick: g.throwTick,
          effectTick: g.effectTick,
          destroyTick: g.destroyTick,
          throwX: g.throwPosition.x,
          throwY: g.throwPosition.y,
          effectX: g.effectPosition.x,
          effectY: g.effectPosition.y,
          effectZ: g.effectPosition.z,
          firePoints: g.firePoints ?? null,
        })),
        projectiles: grid.projectiles.map((raw) => {
          const { grenade, throwerIndex, startTick, x, y, z } = decodeProjectile(
            raw,
            grid,
            replay,
            pkg.players,
          );
          return { grenade, throwerIndex, startTick, x, y, z };
        }),
        groundWeapons: spans ? (spans.get(roundNumber) ?? []) : null,
        bombEvents,
        bomb: lifecycle
          ? {
              plantTick: lifecycle.plant.tick,
              ...lifecycle.plant.position,
              defuseTick: lifecycle.defuseTick,
              explodeTick: lifecycle.explodeTick,
            }
          : null,
        groundBombs: groundBombs(bombEvents, stop, players),
        groundDefusers: groundDefusers(players, frameCount, row.freezeEndTick, stop),
      };
    },
  };
}

export type ReplayRoundFacts = ReturnType<
  NonNullable<ReturnType<typeof createReplaySource>>['round']
>;

type GroundInterval = Vec3 & { startTick: number; endTick: number };

function groundBombs(
  events: PackageBomb[],
  stop: number,
  players: { frames: { tick: number; alive: boolean; hasBomb: boolean }[] }[],
) {
  const result: GroundInterval[] = [];
  let drop: PackageBomb | undefined;
  let sample = 0;
  function close(endTick: number) {
    if (!drop) return;
    // Some sources omit a pickup between drops. A live carrier bounds the
    // interval, but that sample does not establish the missing event's tick.
    const frames = players[0]?.frames;
    while (frames && sample < frames.length && frames[sample].tick < endTick) {
      const tick = frames[sample].tick;
      if (
        tick > drop.tick &&
        players.some((p) => p.frames[sample].alive && p.frames[sample].hasBomb)
      ) {
        endTick = tick;
        break;
      }
      sample++;
    }
    if (endTick > drop.tick) result.push({ ...drop.position, startTick: drop.tick, endTick });
    drop = undefined;
  }

  for (const event of events) {
    if (event.tick >= stop) break;
    if (event.type === 'dropped') {
      close(event.tick);
      drop = event;
    } else if (['picked_up', 'planted', 'defused', 'exploded'].includes(event.type))
      close(event.tick);
  }
  close(stop);
  return result;
}

type KitFrame = Vec3 & { tick: number; alive: boolean; hasDefuseKit: boolean };

// Kit entities are not tracked. Use the last live position and FIFO only as
// an inference. Process all same-tick losses before gains, regardless of roster order.
function groundDefusers(
  players: { frames: KitFrame[] }[],
  count: number,
  freezeEnd: number,
  stop: number,
) {
  const result: (GroundInterval & { inferred: true })[] = [];
  const active: (Vec3 & { startTick: number })[] = [];
  for (let i = 1; i < count; i++) {
    const tick = players[0]?.frames[i].tick;
    if (tick == null || tick < freezeEnd || tick >= stop) continue;
    let gains = 0;
    for (const { frames } of players) {
      const prev = frames[i - 1],
        current = frames[i];
      if (prev.alive && prev.hasDefuseKit && !current.alive)
        active.push({ startTick: tick, x: prev.x, y: prev.y, z: prev.z });
      // A missing/dead sample can recover with the kit. Do not leave a stale
      // ground marker after the item reappears on a live player.
      if (!prev.hasDefuseKit && current.alive && current.hasDefuseKit) gains++;
    }
    while (active.length && gains-- > 0) {
      const drop = active.shift()!;
      if (drop.startTick < tick) result.push({ ...drop, endTick: tick, inferred: true });
    }
  }
  for (const drop of active) result.push({ ...drop, endTick: stop, inferred: true });
  return result;
}
