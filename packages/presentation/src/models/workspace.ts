import { z } from 'zod';

import { teamKeySchema, sideSchema, grenadeTypeSchema, teamEconomySchema } from './primitives.js';
import { qaReportSchema } from './summary.js';
import { buyQualitySchema } from './buy-quality.js';
import {
  teamsViewSchema,
  timelineEventSchema,
  economyPointSchema,
  playerScoreboardRowSchema,
  playerRoundFactSchema,
  mapViewSchema,
} from './summary.js';

export const workspaceTabSchema = z.object({
  key: z.enum(['overview', 'rounds', 'players', 'economy', 'weapons', 'duels', 'map', 'replay']),
  label: z.string(),
});

export const workspaceKpiSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.string(),
  detail: z.string(),
});

export const workspaceOverviewSchema = z.object({
  kpis: z.array(workspaceKpiSchema),
  story: z.array(z.string()),
});

/** 回合筛选与时间轴用的派生事实（v0.2 query-first），由 analytics 从
 *  kills/bombs/clutches 一次性算好，React 端只做谓词匹配。 */
export const workspaceRoundFacetsSchema = z.object({
  /** 下包点；该回合未下包为 null。 */
  bombSite: z.enum(['a', 'b']).nullable(),
  bombPlantTick: z.number().int().positive().nullable(),
  bombDefuseTick: z.number().int().positive().nullable(),
  firstKillTick: z.number().int().positive().nullable(),
  firstKillSteamId64: z.string().nullable(),
  firstKillTeamKey: teamKeySchema.nullable(),
  /** 该回合的残局（若有）：clutch start tick 作时间轴锚点。 */
  clutch: z
    .object({
      steamId64: z.string(),
      teamKey: teamKeySchema,
      opponentCount: z.number().int().min(1).max(5),
      won: z.boolean(),
      tick: z.number().int().positive(),
    })
    .nullable(),
  utilityThrowerSteamIds: z.array(z.string()).optional(),
  /** 单人单回合最高击杀数（≥3 即多杀回合）。 */
  maxKillsByOnePlayer: z.number().int().nonnegative(),
  wallbangKills: z.number().int().nonnegative(),
  throughSmokeKills: z.number().int().nonnegative(),
});

export const workspaceRoundSchema = z.object({
  roundNumber: z.number().int().positive(),
  scoreBefore: z.string(),
  winnerTeamKey: teamKeySchema,
  winnerSide: sideSchema,
  endReason: z.string(),
  teamAEconomy: teamEconomySchema,
  teamBEconomy: teamEconomySchema,
  events: z.array(timelineEventSchema),
  playerFacts: z.array(playerRoundFactSchema),
  /** 旧模型可缺省；缺省时回合筛选器自动隐藏对应维度。 */
  facets: workspaceRoundFacetsSchema.optional(),
});

export const workspacePlayerSchema = z.object({
  row: playerScoreboardRowSchema,
  teamName: z.string(),
  summary: z.array(z.string()),
  rrBreakdown: z.array(
    z.object({
      key: z.enum(['combat', 'trade', 'mapControl', 'clutch', 'objective', 'utility']),
      label: z.string(),
      value: z.number(),
    }),
  ),
  roundFacts: z.array(playerRoundFactSchema),
  roundSummary: z.object({
    survived: z.number().int().nonnegative(),
    openingKills: z.number().int().nonnegative(),
    tradeKills: z.number().int().nonnegative(),
  }),
});

/** 武器统计行（比赛级，按击杀数降序）。 */
export const workspaceWeaponRowSchema = z.object({
  weapon: z.string(),
  label: z.string(),
  kills: z.number().int().nonnegative(),
  headshotPercent: z.number().min(0).max(100).nullable(),
  /** 有效生命伤害合计（healthDamage 口径，与 ADR 一致）。 */
  damage: z.number().int().nonnegative(),
  wallbangKills: z.number().int().nonnegative(),
  noScopeKills: z.number().int().nonnegative(),
  throughSmokeKills: z.number().int().nonnegative(),
  topKillerName: z.string().nullable(),
  topKillerKills: z.number().int().nonnegative(),
});

export const workspaceDuelPlayerSchema = z.object({
  steamId64: z.string(),
  name: z.string(),
  teamKey: teamKeySchema,
});

/** 对位：击杀矩阵 + 开局对枪统计。players 顺序 = teamA 在前。 */
export const workspaceDuelsSchema = z.object({
  players: z.array(workspaceDuelPlayerSchema),
  /** matrix[i][j] = players[i] 击杀 players[j] 的次数（含队友误伤致死）。 */
  matrix: z.array(z.array(z.number().int().nonnegative())),
  openings: z.array(
    z.object({
      steamId64: z.string(),
      name: z.string(),
      teamKey: teamKeySchema,
      openingKills: z.number().int().nonnegative(),
      openingDeaths: z.number().int().nonnegative(),
      /** 开局对枪胜率（0–100）；无开局对枪时 null。 */
      winRatePercent: z.number().min(0).max(100).nullable(),
    }),
  ),
});

export const workspaceMapModeSchema = z.object({
  key: z.enum(['death', 'kill', 'grenade', 'bomb', 'position']),
  label: z.string(),
  count: z.number().int().nonnegative(),
});

export const workspaceSpatialPointSchema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  roundNumber: z.number().int().positive(),
  teamKey: teamKeySchema.nullable(),
  steamId64: z.string().nullable(),
  side: sideSchema.nullable(),
  kind: z.enum(['kill', 'death', 'grenade', 'bomb', 'position']),
  grenadeType: grenadeTypeSchema.nullable(),
});

export const workspaceMapSchema = z.object({
  view: mapViewSchema,
  modes: z.array(workspaceMapModeSchema),
  points: z.array(workspaceSpatialPointSchema),
  status: z.object({
    hasRadar: z.boolean(),
    hasPositionData: z.boolean(),
    message: z.string().nullable(),
  }),
});

const replayPositionSchema = z.object({ x: z.number(), y: z.number(), z: z.number() });
const replayPosture = {
  isScoped: z.boolean(),
  isWalking: z.boolean(),
  isAirborne: z.boolean(),
  isDucking: z.boolean(),
  isInReload: z.boolean(),
};

export const workspaceReplayLoadoutSchema = z.object({
  /** Freeze-end equipment only. Never a substitute for an observed frame. */
  hasHelmet: z.boolean().optional(),
  /** 回合 freeze time 的主武器；手枪/eco 局可能为 null。 */
  primaryWeapon: z.string().nullable(),
  /** 回合 freeze time 的副武器；极少数丢枪/拾枪状态可能为 null。 */
  secondaryWeapon: z.string().nullable(),
  grenadeCount: z.number().int().nonnegative(),
  /** 具体持有道具类型；旧 v3 导出包只有 grenadeCount，此数组为空。 */
  grenades: z.array(grenadeTypeSchema).default([]),
});

export const workspaceReplayFrameSchema = z.object({
  tick: z.number().int().positive(),
  x: z.number(),
  y: z.number(),
  z: z.number(),
  yaw: z.number(),
  hp: z.number().int().nonnegative().max(100),
  pitch: z.number().optional(),
  armor: z.number().int().nonnegative().max(100).optional(),
  money: z.number().int().optional(),
  equipValue: z.number().int().optional(),
  ammo: z.number().int().nullish(),
  weapon: z.string().nullable(),
  /** 原始武器 key，用于物品分类。weapon 保留历史展示名。 */
  weaponKey: z.string().nullish(),
  /** null/缺省为整列未提供，空数组是原始空采样，可能无道具或未知。 */
  grenades: z.array(grenadeTypeSchema).nullish(),
  alive: z.boolean(),
  flashed: z.boolean(),
  flashRemainingSeconds: z.number().nonnegative().optional(),
  hasDefuseKit: z.boolean(),
  hasBomb: z.boolean(),
  /** 3.1+ 的逐帧观测。旧缓存可能只包含经济行投影，不把未知标为 false。 */
  hasHelmet: z.boolean().nullish(),
  isScoped: replayPosture.isScoped.nullish(),
  isWalking: replayPosture.isWalking.nullish(),
  isAirborne: replayPosture.isAirborne.nullish(),
  isDucking: replayPosture.isDucking.nullish(),
  isInReload: replayPosture.isInReload.nullish(),
});

export const workspaceReplayPlayerSchema = z.object({
  playerIndex: z.number().int().nonnegative().optional(),
  steamId64: z.string(),
  name: z.string(),
  teamKey: teamKeySchema,
  side: sideSchema,
  crosshairCode: z.string().nullish(),
  loadout: workspaceReplayLoadoutSchema.nullish(),
  frames: z.array(workspaceReplayFrameSchema),
});

export const workspaceKillEventSchema = z.object({
  id: z.string(),
  tick: z.number().int().positive(),
  killerName: z.string().nullable(),
  killerBlinded: z.boolean().nullish(),
  killerTeamKey: teamKeySchema.nullable(),
  victimName: z.string(),
  weapon: z.string(),
  headshot: z.boolean(),
  throughSmoke: z.boolean(),
  noScope: z.boolean(),
  flashAssist: z.boolean(),
  tradeKill: z.boolean(),
  wallbang: z.boolean(),
  /** 击杀连线图层用的 world 坐标；旧模型缺省 null（连线图层降级隐藏）。 */
  killerX: z.number().nullable().optional().default(null),
  killerY: z.number().nullable().optional().default(null),
  killerZ: z.number().nullable().optional().default(null),
  victimX: z.number().nullable().optional().default(null),
  victimY: z.number().nullable().optional().default(null),
  victimZ: z.number().nullable().optional().default(null),
});

/** 回合内一颗道具的完整生命周期（world 坐标），来自 grenades.json。 */
export const workspaceReplayGrenadeSchema = z.object({
  grenadeId: z.string().nullable().optional().default(null),
  throwerIndex: z.number().int().nonnegative().nullable().optional().default(null),
  firePoints: z.array(replayPositionSchema).nullish(),
  grenade: grenadeTypeSchema,
  /** 投掷者在该回合的阵营；烟雾边框按 T/CT 着色，而不是固定 teamA/teamB。 */
  throwerSide: sideSchema.nullable().optional().default(null),
  throwTick: z.number().int().positive(),
  effectTick: z.number().int().positive(),
  /** 效果消失 tick；导出包缺失时 null，渲染端按道具类型取默认时长。 */
  destroyTick: z.number().int().positive().nullable(),
  throwX: z.number(),
  throwY: z.number(),
  effectX: z.number(),
  effectY: z.number(),
  effectZ: z.number().optional(),
});

/** 道具飞行轨迹（v2.3+ 导出包才有），与玩家帧同一时间网格。 */
export const workspaceReplayProjectileSchema = z.object({
  grenade: grenadeTypeSchema,
  throwerIndex: z.number().int().nonnegative().nullable().optional().default(null),
  startTick: z.number().int().positive(),
  x: z.array(z.number()),
  y: z.array(z.number()),
  z: z.array(z.number()).optional(),
});

/** C4 掉落期间（world 坐标）：从 dropped 到被捡起/安放之间的地面标记。 */
export const workspaceReplayGroundBombSchema = z.object({
  startTick: z.number().int().positive(),
  endTick: z.number().int().positive(),
  x: z.number(),
  y: z.number(),
  z: z.number().optional(),
});

/** 拆弹器掉落期间（world 坐标）：持 kit 的 CT 阵亡 → kit 落地，直到被捡起/回合结束。 */
export const workspaceReplayGroundDefuserSchema = z.object({
  inferred: z.literal(true).optional(),
  startTick: z.number().int().positive(),
  endTick: z.number().int().positive(),
  x: z.number(),
  y: z.number(),
  z: z.number().optional(),
});

/** C4 事件锚点（world 坐标）：plant 之后在落点定格显示。 */
export const workspaceReplayBombSchema = z.object({
  plantTick: z.number().int().positive(),
  x: z.number(),
  y: z.number(),
  z: z.number().optional(),
  defuseTick: z.number().int().positive().nullable(),
  explodeTick: z.number().int().positive().nullable(),
});

export const workspaceReplayShotEventSchema = z.object({
  ammo: z.number().int().nullish(),
  posture: z.object(replayPosture).nullish(),
  tick: z.number().int().positive(),
  playerSteamId64: z.string(),
  weapon: z.string().nullable(),
});

export const workspaceReplayDamageEventSchema = z.object({
  attackerPosition: replayPositionSchema.nullish(),
  victimPosition: replayPositionSchema.optional(),
  enemy: z.boolean().nullish(),
  tick: z.number().int().positive(),
  victimSteamId64: z.string(),
  attackerSteamId64: z.string().nullable(),
  healthDamage: z.number().int().nonnegative(),
});

const replayBombEventSchema = z.object({
  roundNumber: z.number().int().positive(),
  tick: z.number().int().positive(),
  type: z.enum([
    'plant_begin',
    'plant_abort',
    'planted',
    'defuse_begin',
    'defuse_abort',
    'defused',
    'exploded',
    'dropped',
    'picked_up',
  ]),
  site: z.enum(['a', 'b']).nullable(),
  actorIndex: z.number().int().nonnegative().nullable(),
  position: replayPositionSchema,
});

const replayGroundWeaponSchema = z.object({
  roundNumber: z.number().int().positive(),
  entityId: z.number().int().nonnegative(),
  weapon: z.string(),
  startTick: z.number().int().positive(),
  endTick: z.number().int().positive(),
  previousOwnerIndex: z.number().int().nonnegative().nullable(),
  startPosition: replayPositionSchema,
  endPosition: replayPositionSchema,
});

export const workspaceReplayRoundSchema = z.object({
  sourceId: z.string().min(1).optional(),
  mapName: z.string().optional(),
  tickrate: z.number().int().positive().optional(),
  bombEvents: z.array(replayBombEventSchema).optional(),
  groundWeapons: z.array(replayGroundWeaponSchema).nullish(),
  roundNumber: z.number().int().positive(),
  startTick: z.number().int().positive(),
  /** 比赛钟开始倒计时的 freeze end tick。 */
  freezeEndTick: z.number().int().positive(),
  tickStep: z.number().int().positive(),
  frameCount: z.number().int().nonnegative(),
  players: z.array(workspaceReplayPlayerSchema),
  kills: z.array(workspaceKillEventSchema),
  grenades: z.array(workspaceReplayGrenadeSchema),
  projectiles: z.array(workspaceReplayProjectileSchema),
  shots: z.array(workspaceReplayShotEventSchema).nullish(),
  damages: z.array(workspaceReplayDamageEventSchema).nullish(),
  /** 该回合未下包时 null。 */
  bomb: workspaceReplayBombSchema.nullable(),
  /** C4 掉落在地上的区间（掉落→捡起/安放）。数组可能为空。 */
  groundBombs: z.array(workspaceReplayGroundBombSchema).default([]),
  /** 拆弹器掉落在地上的区间（持 kit 的 CT 阵亡→被捡起/回合结束）。数组可能为空。 */
  groundDefusers: z.array(workspaceReplayGroundDefuserSchema).default([]),
  /** 回合官方结束 tick（rounds.json endTick）。旧缓存缺省。 */
  officialEndTick: z.number().int().positive().optional(),
  /** 回放目标结束 tick：优先使用下一回合 startTick，保留回合结束余韵但不拉到过长窗口。 */
  targetEndTick: z.number().int().positive().optional(),
});

export const workspaceReplaySchema = z.object({
  matchId: z.string().optional(),
  available: z.boolean(),
  sampleRate: z.number().int().positive().nullable(),
  tickrate: z.number().int().positive().nullable(),
  rounds: z.array(workspaceReplayRoundSchema),
  capabilities: z.object({
    hasDefuseKit: z.boolean(),
  }),
});

export const matchWorkspaceModelSchema = z.object({
  version: z.enum(['cs2-demo-analysis-kit/workspace-0.3', 'cs2-demo-analysis-kit/workspace-0.4']),
  sourceSchemaVersion: z.string().regex(/^cs2-demo-format\/3\.\d+$/),
  title: z.string(),
  subtitle: z.string(),
  scoreline: z.string(),
  mapName: z.string(),
  teams: teamsViewSchema,
  tabs: z.array(workspaceTabSchema),
  overview: workspaceOverviewSchema,
  scoreboard: z.array(playerScoreboardRowSchema),
  rounds: z.array(workspaceRoundSchema),
  reportHighlights: z.array(
    z.object({
      roundNumber: z.number().int().positive(),
      scoreBefore: z.string(),
      winnerSide: sideSchema,
      tags: z.array(z.string()),
    }),
  ),
  players: z.array(workspacePlayerSchema),
  economy: z.array(economyPointSchema),
  buyQuality: buyQualitySchema,
  weapons: z.array(workspaceWeaponRowSchema),
  duels: workspaceDuelsSchema,
  map: workspaceMapSchema,
  replay: workspaceReplaySchema,
  adminQa: qaReportSchema,
});

export type WorkspaceTab = z.infer<typeof workspaceTabSchema>;
export type WorkspaceRoundFacets = z.infer<typeof workspaceRoundFacetsSchema>;
export type WorkspaceKpi = z.infer<typeof workspaceKpiSchema>;
export type WorkspaceRound = z.infer<typeof workspaceRoundSchema>;
export type WorkspaceWeaponRow = z.infer<typeof workspaceWeaponRowSchema>;
export type WorkspaceDuels = z.infer<typeof workspaceDuelsSchema>;
export type WorkspacePlayer = z.infer<typeof workspacePlayerSchema>;
export type WorkspaceSpatialPoint = z.infer<typeof workspaceSpatialPointSchema>;
export type WorkspaceReplayLoadout = z.infer<typeof workspaceReplayLoadoutSchema>;
export type WorkspaceReplayFrame = z.infer<typeof workspaceReplayFrameSchema>;
export type WorkspaceReplayPlayer = z.infer<typeof workspaceReplayPlayerSchema>;
export type WorkspaceKillEvent = z.infer<typeof workspaceKillEventSchema>;
export type WorkspaceReplayGrenade = z.infer<typeof workspaceReplayGrenadeSchema>;
export type WorkspaceReplayProjectile = z.infer<typeof workspaceReplayProjectileSchema>;
export type WorkspaceReplayGroundBomb = z.infer<typeof workspaceReplayGroundBombSchema>;
export type WorkspaceReplayGroundDefuser = z.infer<typeof workspaceReplayGroundDefuserSchema>;
export type WorkspaceReplayBomb = z.infer<typeof workspaceReplayBombSchema>;
export type WorkspaceReplayShotEvent = z.infer<typeof workspaceReplayShotEventSchema>;
export type WorkspaceReplayDamageEvent = z.infer<typeof workspaceReplayDamageEventSchema>;
export type WorkspaceReplayRound = z.infer<typeof workspaceReplayRoundSchema>;
export type MatchWorkspaceModel = z.infer<typeof matchWorkspaceModelSchema>;

export type WorkspaceReplay = z.infer<typeof workspaceReplaySchema>;
