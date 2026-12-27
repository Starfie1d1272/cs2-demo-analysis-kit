import {
  createPlayerRoundIndex,
  type DemoPackage,
  type PackagePlayer,
  type PackageRound,
  type Side,
  type TeamKey,
} from '@cs2dak/contract';

/**
 * v3 基础设施：playerIndex → player 解析与 per-round side 推导。
 * 所有下游模块统一经此层取 player / side，禁止散落的 steamId64 查找。
 */
export interface PlayerResolver {
  /** players.json 原始行序（playerIndex 的真相源） */
  readonly players: readonly PackagePlayer[];
  byIndex(index: number): PackagePlayer;
  byIndexOrNull(index: number | null | undefined): PackagePlayer | null;
  /** 同一局内 steamId64 → playerIndex（cohort 身份归并入口用） */
  indexOfSteamId(steamId64: string): number | null;
  /** playerIndex 对应的 steamId64；index 无效返回空串。 */
  steamIdOf(index: number | null | undefined): string;
  /** playerIndex 对应的玩家名；index 无效返回 null。 */
  nameByIndex(index: number | null | undefined): string | null;
  /** 玩家在指定回合所处 side（由 teamKey + rounds.teamASide/BSide 推导） */
  sideOf(playerIndex: number, roundNumber: number): Side;
  /** 指定回合某 teamKey 的 side */
  teamSideOf(teamKey: TeamKey, roundNumber: number): Side;
}

export function createPlayerResolver(
  players: readonly PackagePlayer[],
  rounds: readonly PackageRound[],
): PlayerResolver {
  return adaptPlayerRoundIndex(players, createPlayerRoundIndex(players, rounds));
}

export function adaptPlayerRoundIndex(
  players: readonly PackagePlayer[],
  index: ReturnType<typeof createPlayerRoundIndex>,
): PlayerResolver {
  const byIndex = (playerIndex: number): PackagePlayer => {
    const player = index.player(playerIndex);
    if (!player)
      throw new Error(`playerIndex ${playerIndex} out of range (players=${players.length})`);
    return player;
  };

  const teamSideOf = (teamKey: TeamKey, roundNumber: number): Side => {
    const side = index.teamSideOf(teamKey, roundNumber);
    if (side === undefined) throw new Error(`Unknown roundNumber ${roundNumber}`);
    return side;
  };

  const byIndexOrNull = (index: number | null | undefined): PackagePlayer | null =>
    index === null || index === undefined ? null : byIndex(index);

  return {
    players,
    byIndex,
    byIndexOrNull,
    indexOfSteamId: (steamId64) => index.indexOfSteamId(steamId64) ?? null,
    steamIdOf: (index) => byIndexOrNull(index)?.steamId64 ?? '',
    nameByIndex: (index) => byIndexOrNull(index)?.name ?? null,
    sideOf: (playerIndex, roundNumber) => teamSideOf(byIndex(playerIndex).teamKey, roundNumber),
    teamSideOf,
  };
}

export function createResolverFromPackage(pkg: DemoPackage): PlayerResolver {
  return createPlayerResolver(pkg.players, pkg.rounds);
}
