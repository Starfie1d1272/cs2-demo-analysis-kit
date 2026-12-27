import { normalizeReplayViewState, type ReplayViewState } from '@cs2dak/presentation';
import type {
  MapView,
  WorkspaceReplay,
  WorkspaceReplayFrame,
  WorkspaceReplayLoadout,
} from '@cs2dak/presentation';
import { displayWeaponName } from '@cs2dak/presentation/weapons';
import { deriveReplayClock, replayEndTick } from '@cs2dak/presentation/replay-clock';
import { getMapDefinition } from '@cs2dak/maps/calibration';
import { getItem, getLatestSnapshot } from '@cs2-toolkit/game-data';
import {
  createRadarMapInfo,
  createUrlRadarAssetBinding,
  type RadarAssetProvider,
  type RadarDiagnostic,
  type RadarMapInfo,
  type RadarStatus,
  type RadarThemeInput,
  type RadarVerifiedMapAssets,
} from '@cs2-toolkit/radar';
import {
  classifyMapLayer,
  radarCanvasPoint,
  radarPointInsideViewport,
  resolveRadarCanvasPlacement,
  worldToNormalized,
} from '@cs2-toolkit/radar/geometry';
import { RadarView } from '@cs2-toolkit/radar/react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useReplayPlaybackClock } from '../replay/replay-playback-clock';
import {
  createReplaySampler,
  replayFrameIndex,
  replayTickrate,
  selectActiveGroundDefusers,
  tickToTimeMs,
} from '@cs2-toolkit/replay';
import { KillFeed } from './KillFeed';
import { Panel } from './Panel';

const TEAM_COLORS = { teamA: '#ff7a21', teamB: '#49b6ff' };

export const DAK_REPLAY_THEME: RadarThemeInput = {
  layout: 'clean',
  siteBadges: true,
  artwork: {
    activeFloorAlpha: 0.86,
    inactiveFloorAlpha: 0.86,
    unknownFloorAlpha: 0.86,
  },
  presentation: {
    playerScale: 0.72,
    entityFloorEmphasis: 'equal',
    defuseKitStyle: 'text',
    smokeTimerStyle: 'seconds',
    bombStyle: 'badge',
    projectileOutline: 'subtle',
  },
};

function radarStatusMessage(status: RadarStatus, diagnostic: RadarDiagnostic | null) {
  if (status === 'recovering') return '正在恢复 WebGL 2 雷达…';
  if (status !== 'unavailable') return null;
  if (diagnostic?.code.startsWith('webgl-')) return 'WebGL 2 雷达不可用。';
  if (diagnostic?.code === 'map-calibration-mismatch') return '雷达素材与地图校准不匹配。';
  return '雷达地图资源不可用。';
}

export interface ReplayViewerProps {
  replay: WorkspaceReplay;
  map: MapView;
  state: ReplayViewState | null;
  onStateChange: (next: ReplayViewState | null) => void;
  assetProvider?: RadarAssetProvider | null;
  verifiedAssets?: RadarVerifiedMapAssets | null;
}

export function ReplayViewer({
  replay,
  map,
  state,
  onStateChange,
  assetProvider,
  verifiedAssets,
}: ReplayViewerProps) {
  const [status, setStatus] = useState<RadarStatus>('loading');
  const [diagnostic, setDiagnostic] = useState<RadarDiagnostic | null>(null);
  const hostAssets = assetProvider && verifiedAssets ? verifiedAssets : null;
  const lowerRadarImageUrl = hostAssets
    ? (hostAssets.floors.lower?.url ?? null)
    : map.lowerRadarImageUrl;
  const viewMap = { ...map, lowerRadarImageUrl };
  const normalized = normalizeReplayViewState(replay, viewMap, state);
  useEffect(() => {
    if (JSON.stringify(state) !== JSON.stringify(normalized)) onStateChange(normalized);
  }, [
    state,
    normalized?.roundNumber,
    normalized?.tick,
    normalized?.playing,
    normalized?.speed,
    normalized?.layers.trace,
    normalized?.layers.killLines,
    normalized?.layers.grenades,
    normalized?.level,
    onStateChange,
  ]);
  const mapDef = useMemo(
    () => getMapDefinition(map.name, { revision: map.assetRevision }),
    [map.name, map.assetRevision],
  );
  const baseMapInfo = useMemo(() => (mapDef ? createRadarMapInfo(mapDef) : null), [mapDef]);
  const round = replay.rounds.find((row) => row.roundNumber === normalized?.roundNumber);
  const playing = normalized?.playing ?? false;
  const speed = normalized?.speed ?? 1;
  const layers = normalized?.layers ?? { trace: false, killLines: true, grenades: true };
  const tickrate = replayTickrate(round?.tickrate ?? replay.tickrate);
  // Legacy sessions without an identity must not share a boundary after a source switch.
  const sourceId = useMemo(
    () => round?.sourceId ?? (replay.matchId?.trim() || `local:${crypto.randomUUID()}`),
    [round?.sourceId, replay],
  );
  const update = (patch: Partial<ReplayViewState>) => {
    if (normalized)
      onStateChange(normalizeReplayViewState(replay, viewMap, { ...normalized, ...patch }));
  };
  const setRoundNumber = (roundNumber: number) => {
    const next = replay.rounds.find((row) => row.roundNumber === roundNumber);
    if (next) update({ roundNumber, tick: next.freezeEndTick, playing: false });
  };
  // Stable per-player numbers: teamA → 1-5, teamB → 6-0.
  // Computed from round.players order so the mapping is consistent across frames.
  const playerNumbers = useMemo(() => {
    const result: Record<string, string> = {};
    if (!round) return result;
    round.players
      .filter((p) => p.teamKey === 'teamA')
      .forEach((p, i) => {
        result[p.steamId64] = String(i + 1);
      });
    round.players
      .filter((p) => p.teamKey === 'teamB')
      .forEach((p, i) => {
        result[p.steamId64] = String((i + 6) % 10);
      });
    return result;
  }, [round]);

  const urlBinding = useMemo(
    () =>
      !hostAssets && baseMapInfo && map.radarImageUrl
        ? createUrlRadarAssetBinding({
            mapInfo: baseMapInfo,
            defaultUrl: map.radarImageUrl,
            lowerUrl: lowerRadarImageUrl,
          })
        : null,
    [hostAssets, baseMapInfo, map.radarImageUrl, lowerRadarImageUrl],
  );
  const effectiveMapInfo = useMemo<RadarMapInfo | null>(() => {
    if (hostAssets && baseMapInfo) {
      if (baseMapInfo.requiredFloors.includes('lower') && !hostAssets.floors.lower) {
        return { ...baseMapInfo, requiredFloors: ['default'], layers: ['single'] };
      }
      return baseMapInfo;
    }
    return urlBinding?.mapInfo ?? baseMapInfo;
  }, [hostAssets, baseMapInfo, urlBinding]);
  const effectiveProvider = hostAssets ? assetProvider : urlBinding?.provider;
  const effectiveVerifiedAssets = hostAssets ?? urlBinding?.verifiedAssets;

  const sampler = useMemo(
    () =>
      round && mapDef
        ? createReplaySampler({
            sourceId,
            tickrate,
            round,
            map: mapDef,
            teamColors: TEAM_COLORS,
            mapInfo: effectiveMapInfo ?? undefined,
            playerNumbers,
          })
        : null,
    [round, sourceId, tickrate, mapDef, effectiveMapInfo, playerNumbers],
  );
  const sampleOptions = useMemo(
    () => ({
      showGrenades: layers.grenades,
      grenadeTrailMode: 'full-history' as const,
    }),
    [layers.grenades],
  );
  const {
    renderSource,
    seek,
    currentTick: playbackTick,
  } = useReplayPlaybackClock(round, tickrate, sampler, normalized, onStateChange, sampleOptions);
  const endTick = round ? replayEndTick(round) : 0;

  // 2D 时间轴锚点：首杀 / 每次击杀 / 下包拆包（freeze end = 起点本身）
  const anchors = useMemo(() => {
    const list: { tick: number; kind: string; label: string }[] = [];
    if (!round) return list;
    round.kills.forEach((kill, i) => {
      list.push({
        tick: kill.tick,
        kind: i === 0 ? 'firstkill' : 'kill',
        label: `${i === 0 ? '首杀' : '击杀'}：${kill.killerName ?? '?'} → ${kill.victimName}`,
      });
    });
    if (round.bomb) {
      list.push({ tick: round.bomb.plantTick, kind: 'bomb', label: '下包' });
      if (round.bomb.defuseTick != null)
        list.push({ tick: round.bomb.defuseTick, kind: 'defuse', label: '拆包' });
    }
    for (const event of round.bombEvents ?? []) {
      if (event.type === 'plant_abort' || event.type === 'defuse_abort') {
        const plant = event.type === 'plant_abort';
        list.push({
          tick: event.tick,
          kind: plant ? 'bomb' : 'defuse',
          label: plant ? '取消下包' : '取消拆包',
        });
      }
    }
    return list.filter((a) => a.tick >= round.startTick && a.tick <= endTick);
  }, [round, endTick]);
  const seekTick = (tick: number) => {
    if (!round) return;
    const nextTick = Math.max(round.startTick, Math.min(endTick, tick));
    seek(nextTick);
    update({ tick: nextTick, playing: false });
  };

  if (!replay.available || !round) {
    return (
      <Panel title="2D 回放">
        <p className="dak-muted">该导出包不含回放流。</p>
      </Panel>
    );
  }

  const currentTick = normalized?.tick ?? round.startTick;
  // normalizeReplayViewState excludes empty rounds and clamps to the observed range.
  const dataFrameIndex = replayFrameIndex(round, currentTick)!;
  const replayClock = deriveReplayClock(round, currentTick, tickrate);
  // C4 can change hands between observations. Use the same event-aware sampler as the radar.
  const carrierId = sampler
    ?.sample(tickToTimeMs(currentTick, round.startTick, tickrate), { showGrenades: false })
    .players.find((player) => player.bombCarrier)?.sourcePlayerId;
  const currentPlayers = round.players.flatMap((player) => {
    const frame = player.frames[dataFrameIndex];
    return frame ? [{ player, frame }] : [];
  });
  const stepTicks = Math.max(1, Math.round(tickrate / 2));
  const statusMessage = radarStatusMessage(status, diagnostic);

  const multiLayer = (effectiveMapInfo?.layers.length ?? 0) > 1;
  const projectWorldPoint = (x: number, y: number, z: number | null | undefined) => {
    if (!effectiveMapInfo || !mapDef || (multiLayer && z == null)) return null;
    const normalizedPoint = worldToNormalized({ x, y }, effectiveMapInfo.calibration);
    if (
      normalizedPoint.x < 0 ||
      normalizedPoint.x > 1 ||
      normalizedPoint.y < 0 ||
      normalizedPoint.y > 1
    ) {
      return null;
    }
    const layer = multiLayer && z != null ? classifyMapLayer(z, mapDef.calibration) : 'single';
    const placement = resolveRadarCanvasPlacement(
      effectiveMapInfo.mapId,
      layer,
      'clean',
      undefined,
      effectiveMapInfo.calibrationSha256,
    );
    if (placement !== null && !radarPointInsideViewport(normalizedPoint, placement.viewport)) {
      return null;
    }
    return {
      layer,
      ...radarCanvasPoint(normalizedPoint, placement?.viewport ?? null, placement?.rect ?? null),
    };
  };
  const activeGroundDefusers = selectActiveGroundDefusers(round, currentTick);

  const selectedRoundIndex = Math.max(
    0,
    replay.rounds.findIndex((row) => row.roundNumber === round.roundNumber),
  );
  const seekRoundByOffset = (offset: number) => {
    const next =
      replay.rounds[Math.max(0, Math.min(replay.rounds.length - 1, selectedRoundIndex + offset))];
    if (next) setRoundNumber(next.roundNumber);
  };
  const rosterTeams = (['teamA', 'teamB'] as const).map((teamKey) => ({
    teamKey,
    side: currentPlayers.find(({ player }) => player.teamKey === teamKey)?.player.side ?? null,
    rows: [...currentPlayers]
      .filter(({ player }) => player.teamKey === teamKey)
      .sort((a, b) => {
        const na = Number(playerNumbers[a.player.steamId64] ?? '99');
        const nb = Number(playerNumbers[b.player.steamId64] ?? '99');
        return (na === 0 ? 10 : na) - (nb === 0 ? 10 : nb);
      }),
  }));
  const renderRosterTeam = (team: (typeof rosterTeams)[number]) => (
    <section className="dak-roster-team" key={team.teamKey} aria-label={`${team.teamKey} 当前状态`}>
      <div className="dak-roster-team-head">
        <span className={`dak-team-dot dak-team-dot-${team.teamKey}`} />
        <b>{team.side ? team.side.toUpperCase() : team.teamKey}</b>
        <small>{team.rows.length}/5</small>
      </div>
      <div className="dak-frame-player-list">
        {team.rows.map(({ player, frame }) => {
          // Pre-extraction sessions populated hasHelmet from buy-time equipment.
          const helmet = round.sourceId ? frame.hasHelmet : null;
          const heldUtility = frame.grenades?.length ? heldUtilityLabel(frame.grenades) : null;
          const posture = [
            frame.isScoped && '开镜',
            frame.isWalking && '静步',
            frame.isAirborne && '腾空',
            frame.isDucking && '蹲伏',
            frame.isInReload && '换弹',
          ]
            .filter(Boolean)
            .join(' ');
          const weapon = frame.weaponKey === undefined ? frame.weapon : frame.weaponKey;
          const heldGun = weapon && isGunWeapon(weapon) ? weapon : null;
          // Compare display names after classifying the observed weapon key.
          const heldGunLabel = heldGun ? displayWeaponName(heldGun) : null;
          const primaryLabel = loadoutLabel(player.loadout?.primaryWeapon);
          const secondaryLabel = loadoutLabel(player.loadout?.secondaryWeapon);
          const changedGun =
            (primaryLabel != null || secondaryLabel != null) &&
            heldGunLabel != null &&
            heldGunLabel !== primaryLabel &&
            heldGunLabel !== secondaryLabel;
          const primary = changedGun
            ? heldGunLabel
            : (primaryLabel ?? secondaryLabel ?? heldGunLabel ?? '—');
          return (
            <div
              className={`dak-frame-player-row${!frame.alive ? ' dak-frame-player-row-dead' : ''}`}
              key={player.steamId64}
            >
              <span className="dak-frame-player-num">{playerNumbers[player.steamId64] ?? '?'}</span>
              <span className="dak-frame-player-name" title={player.crosshairCode ?? undefined}>
                {player.name}
              </span>
              {frame.alive ? (
                <small className="dak-frame-loadout">
                  <span className="dak-frame-primary">
                    {primary}
                    {changedGun && <span title="与冻结期装备不同">*</span>}
                  </span>
                  {player.loadout?.primaryWeapon && secondaryLabel && !changedGun && (
                    <span>{secondaryLabel}</span>
                  )}
                  {heldGun && frame.ammo != null && frame.ammo >= 0 && (
                    <span title={heldGunLabel ?? undefined}>弹 {frame.ammo}</span>
                  )}
                  {posture && <span>{posture}</span>}
                  {heldUtility && <span>{heldUtility}</span>}
                  {frame.armor != null && frame.armor > 0 && (
                    <span>{helmet == null ? '护甲' : helmet ? '全甲' : '半甲'}</span>
                  )}
                  {frame.hasDefuseKit && <span>kit</span>}
                  {(sampler ? carrierId === player.steamId64 : frame.hasBomb) && <span>C4</span>}
                  {frame.flashed && (
                    <span>
                      白
                      {frame.flashRemainingSeconds != null &&
                        ` ${frame.flashRemainingSeconds.toFixed(1)}s`}
                    </span>
                  )}
                </small>
              ) : (
                <small className="dak-frame-weapon">阵亡</small>
              )}
              {renderHpArmor(frame, helmet)}
            </div>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="dak-replay-layout">
      <section className="dak-replay-controlbar" aria-label="回放控制">
        <div className="dak-replay-round-nav">
          <button
            className="dak-icon-button"
            type="button"
            onClick={() => seekRoundByOffset(-1)}
            disabled={selectedRoundIndex <= 0}
            aria-label="上一回合"
          >
            <ChevronLeft size={17} />
          </button>
          <label className="dak-round-select-label">
            <span>回合</span>
            <select
              className="dak-round-select"
              value={round.roundNumber}
              onChange={(event) => setRoundNumber(Number(event.target.value))}
            >
              {replay.rounds.map((row) => (
                <option key={row.roundNumber} value={row.roundNumber}>
                  R{row.roundNumber} · {row.frameCount} 帧
                </option>
              ))}
            </select>
          </label>
          <button
            className="dak-icon-button"
            type="button"
            onClick={() => seekRoundByOffset(1)}
            disabled={selectedRoundIndex >= replay.rounds.length - 1}
            aria-label="下一回合"
          >
            <ChevronRight size={17} />
          </button>
        </div>
        <div className="dak-playback">
          <button
            className="dak-play-button"
            type="button"
            onClick={() => (playing ? seekTick(playbackTick()) : update({ playing: true }))}
            aria-label={playing ? '暂停' : '播放'}
          >
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button
            className="dak-icon-button"
            type="button"
            onClick={() => seekTick(currentTick - stepTicks)}
            aria-label="后退"
          >
            <ChevronLeft size={17} />
          </button>
          <div className="dak-scrubber-wrap">
            <div className="dak-scrubber-anchors" aria-hidden="true">
              {anchors.map((anchor, i) => (
                <button
                  key={`${anchor.tick}-${i}`}
                  type="button"
                  className={`dak-scrubber-anchor dak-scrubber-anchor-${anchor.kind}`}
                  style={{
                    left: `${endTick > round.startTick ? ((anchor.tick - round.startTick) / (endTick - round.startTick)) * 100 : 0}%`,
                  }}
                  title={anchor.label}
                  onClick={() => seekTick(anchor.tick)}
                />
              ))}
            </div>
            <input
              className="dak-scrubber"
              type="range"
              min={round.startTick}
              max={endTick}
              value={currentTick}
              aria-label="回放进度"
              onChange={(event) => seekTick(Number(event.target.value))}
            />
          </div>
          <button
            className="dak-icon-button"
            type="button"
            onClick={() => seekTick(currentTick + stepTicks)}
            aria-label="前进"
          >
            <ChevronRight size={17} />
          </button>
        </div>
        <div className="dak-replay-statusline" aria-label="当前回放状态">
          <div
            className={`dak-replay-clock dak-replay-clock-${replayClock.phase}`}
            title={
              replayClock.durationSource === 'standard'
                ? '按标准时长估算（非观测倒计时）'
                : undefined
            }
          >
            <span>{replayClock.label === '回合' ? '回合时间' : replayClock.label}</span>
            {replayClock.display !== replayClock.label && <strong>{replayClock.display}</strong>}
          </div>
          <div className="dak-replay-techline" aria-label="回放技术信息">
            <span>R{round.roundNumber}</span>
            <span>Tick {currentTick}</span>
            <span>
              帧 {dataFrameIndex + 1}/{round.frameCount}
            </span>
            <span>{replay.sampleRate ?? '—'} Hz</span>
            {map.assetStatus === 'Reference' && (
              <span title={map.assetRevision ? `参考底图快照：${map.assetRevision}` : '参考底图'}>
                参考底图
              </span>
            )}
          </div>
        </div>
        <div className="dak-replay-togglebar">
          <div className="dak-speed-group" role="group" aria-label="叠加图层">
            {(
              [
                ['trace', '走位轨迹'],
                ['killLines', '击杀连线'],
                ['grenades', '道具轨迹'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={layers[key] ? 'dak-speed dak-speed-active' : 'dak-speed'}
                aria-pressed={layers[key]}
                onClick={() => update({ layers: { ...layers, [key]: !layers[key] } })}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            className="dak-speed-group dak-speed-group-compact"
            role="group"
            aria-label="播放速度"
          >
            {([0.5, 1, 2, 4] as const).map((nextSpeed) => (
              <button
                key={nextSpeed}
                type="button"
                className={speed === nextSpeed ? 'dak-speed dak-speed-active' : 'dak-speed'}
                onClick={() => update({ speed: nextSpeed })}
              >
                {nextSpeed}x
              </button>
            ))}
          </div>
        </div>
      </section>
      <aside className="dak-replay-roster-panel dak-replay-roster-left">
        <div className="dak-roster-board">{renderRosterTeam(rosterTeams[0])}</div>
      </aside>
      <section className="dak-replay-stage-panel" aria-label={`R${round.roundNumber} 2D 回放`}>
        <div className="dak-replay-stage">
          <RadarView
            className="dak-replay-canvas"
            ariaLabel={`R${round.roundNumber} 雷达`}
            source={renderSource}
            assetProvider={effectiveProvider}
            verifiedAssets={effectiveVerifiedAssets}
            theme={DAK_REPLAY_THEME}
            paused={!playing}
            onStatusChange={setStatus}
            onDiagnostic={setDiagnostic}
          />
          {statusMessage && (
            <p
              className="dak-muted dak-replay-stage-status"
              role="status"
              title={diagnostic?.message}
            >
              {statusMessage}
            </p>
          )}
          <KillFeed kills={round.kills} currentTick={currentTick} tickrate={tickrate} />
          {status === 'ready' &&
            effectiveMapInfo &&
            (layers.trace || layers.killLines || activeGroundDefusers.length > 0) && (
              <svg className="dak-replay-trajectories" viewBox="0 0 1000 1000" aria-hidden="true">
                {layers.trace &&
                  currentPlayers.flatMap(({ player, frame }) => {
                    if (!frame.alive) return [];
                    const segments: string[][] = [];
                    let currentSegment: string[] = [];
                    let currentLayer: string | null = null;
                    const flush = () => {
                      if (currentSegment.length >= 2) segments.push(currentSegment);
                      currentSegment = [];
                      currentLayer = null;
                    };
                    for (let i = dataFrameIndex; i >= 0; i -= 1) {
                      const sample = player.frames[i];
                      if (
                        !sample?.alive ||
                        sample.tick !== round.startTick + i * round.tickStep ||
                        currentTick - sample.tick > 10 * tickrate
                      ) {
                        break;
                      }
                      const projected = projectWorldPoint(sample.x, sample.y, sample.z);
                      if (!projected) {
                        flush();
                        continue;
                      }
                      if (currentLayer !== null && projected.layer !== currentLayer) {
                        flush();
                      }
                      currentLayer = projected.layer;
                      currentSegment.push(`${projected.x},${projected.y}`);
                    }
                    flush();
                    return segments.map((points, segIdx) => (
                      <polyline
                        key={`${player.steamId64}-${segIdx}`}
                        className={`dak-replay-playertrace dak-replay-playertrace-${player.teamKey}`}
                        points={points.join(' ')}
                      />
                    ));
                  })}
                {layers.killLines &&
                  round.kills.map((kill, i) => {
                    if (
                      kill.killerX == null ||
                      kill.killerY == null ||
                      kill.victimX == null ||
                      kill.victimY == null
                    )
                      return null;
                    if (currentTick < kill.tick || currentTick > kill.tick + 3 * tickrate)
                      return null;
                    const from = projectWorldPoint(kill.killerX, kill.killerY, kill.killerZ);
                    const to = projectWorldPoint(kill.victimX, kill.victimY, kill.victimZ);
                    if (!from || !to) return null;
                    return (
                      <g key={i}>
                        <line
                          className="dak-replay-killline"
                          x1={from.x}
                          y1={from.y}
                          x2={to.x}
                          y2={to.y}
                        />
                        <circle className="dak-replay-killline-victim" cx={to.x} cy={to.y} r={7} />
                      </g>
                    );
                  })}
                {activeGroundDefusers.map((gd, gdIdx) => {
                  const pos = projectWorldPoint(gd.x, gd.y, gd.z);
                  if (!pos) return null;
                  return (
                    <g key={`gd-${gdIdx}`} className="dak-replay-ground-defuser">
                      <title>根据阵亡与拾取推断的拆弹器</title>
                      <rect
                        x={pos.x - 14}
                        y={pos.y - 8}
                        width={28}
                        height={16}
                        rx={4}
                        fill="rgba(14, 165, 233, 0.28)"
                        stroke="#38bdf8"
                        strokeWidth={1.6}
                        strokeDasharray="3 2"
                      />
                      <text
                        x={pos.x}
                        y={pos.y + 3.5}
                        textAnchor="middle"
                        fill="#e0f2fe"
                        fontSize={10}
                        fontWeight={800}
                        fontFamily="Inter, sans-serif"
                      >
                        kit?
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
        </div>
      </section>
      <aside className="dak-replay-roster-panel dak-replay-roster-right">
        <div className="dak-roster-board">{renderRosterTeam(rosterTeams[1])}</div>
      </aside>
    </div>
  );
}

/** 渲染 HP 条 + 护甲底色（HP 条盖在护甲层上；护甲层满宽时可区分全甲 vs 半甲）。 */
function renderHpArmor(frame: WorkspaceReplayFrame, helmet: WorkspaceReplayFrame['hasHelmet']) {
  const fullArmor = helmet && frame.armor != null && frame.armor >= 100;
  const armorColor = fullArmor ? 'var(--dak-accent)' : 'var(--dak-accent-b)';
  const armorLabel =
    frame.armor == null
      ? '护甲 —'
      : frame.armor === 0
        ? '无甲'
        : helmet == null
          ? `甲 ${frame.armor}`
          : helmet
            ? '全甲'
            : '半甲';
  return (
    <div className="dak-hp-bar-wrap" title={`${frame.hp} HP · ${armorLabel}`}>
      <div className="dak-hp-bar-track">
        <div
          className="dak-hp-bar"
          style={{ width: `${frame.hp}%`, background: hpBarColor(frame.hp) }}
        />
      </div>
      {frame.armor != null && frame.armor > 0 && (
        <div
          className="dak-armor-bar"
          style={{ width: `${frame.armor}%`, background: armorColor }}
        />
      )}
    </div>
  );
}

function hpBarColor(hp: number): string {
  if (hp > 60) return 'var(--dak-ok)';
  if (hp > 30) return 'var(--dak-warn)';
  return 'var(--dak-danger)';
}

// Only show magazine ammo for an identified firearm, never for utility or C4.
function isGunWeapon(weapon: string): boolean {
  if (/^\d+$/.test(weapon)) return false;
  const item = getItem(getLatestSnapshot(), weapon, 'auto');
  return (
    !!item &&
    ['pistol', 'smg', 'shotgun', 'machinegun', 'rifle', 'sniper_rifle'].includes(item.category)
  );
}

function loadoutLabel(weapon: string | null | undefined): string | null {
  if (!weapon) return null;
  // The economy stream can already contain a display name (e.g. "Glock-18").
  return getItem(getLatestSnapshot(), weapon, 'auto') ? displayWeaponName(weapon) : weapon;
}

function heldUtilityLabel(grenades: WorkspaceReplayLoadout['grenades']): string {
  const counts = new Map<WorkspaceReplayLoadout['grenades'][number], number>();
  for (const grenade of grenades) {
    counts.set(grenade, (counts.get(grenade) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([grenade, count]) => `${grenadeShortLabel(grenade)}${count > 1 ? count : ''}`)
    .join(' ');
}

function grenadeShortLabel(grenade: WorkspaceReplayLoadout['grenades'][number]): string {
  if (grenade === 'flashbang') return '闪';
  if (grenade === 'smoke') return '烟';
  if (grenade === 'molotov' || grenade === 'incendiary') return '火';
  if (grenade === 'hegrenade') return '雷';
  return '诱';
}
