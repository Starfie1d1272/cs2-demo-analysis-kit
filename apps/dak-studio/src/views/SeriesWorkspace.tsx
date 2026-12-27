import { useMemo, type ReactNode } from 'react';
import type { SeriesSummary } from '@cs2dak/presentation';
import { hasCurrentAnalysis, type StudioDemoEntry } from '../lib/demo-entry';
import { mapDisplayName, sortEntriesByVeto, type StudioSeriesRecord } from '../lib/series';
import { BpView } from './BpView';

export interface SeriesWorkspaceProps {
  series: StudioSeriesRecord;
  entries: StudioDemoEntry[];
  activeId: string;
  summaryMode: boolean;
  summary: SeriesSummary | null;
  onSelectMap: (entryId: string) => void;
  onShowSummary: () => void;
  children: ReactNode;
}

/** 某地图（de_ 形式）由哪队 pick / 是否决胜图。 */
function pickBadge(series: StudioSeriesRecord, mapName: string): string | null {
  const veto = series.veto;
  if (!veto) return null;
  if (veto.maps.decider === mapName) return '决胜图';
  const picked = veto.maps.picked.find((row) => row.mapName === mapName);
  if (!picked) return null;
  const who =
    picked.teamKey === 'teamA'
      ? series.teamAName
      : picked.teamKey === 'teamB'
        ? series.teamBName
        : null;
  return who ? `${who} PICK` : 'PICK';
}

/** 系列比分：始终按 series 的 A/B 顺序统计，不能继承某张地图里可能反转的 teamA/teamB。 */
export function seriesScore(
  series: Pick<StudioSeriesRecord, 'teamAName' | 'teamBName'>,
  entries: StudioDemoEntry[],
): { winsA: number; winsB: number } | null {
  if (entries.length === 0 || entries.some((entry) => !hasCurrentAnalysis(entry))) return null;
  let winsA = 0;
  let winsB = 0;
  for (const entry of entries) {
    const a = entry.meta.teamAScore;
    const b = entry.meta.teamBScore;
    if (a == null || b == null) return null;
    // 各图 teamA/teamB 命名一致（同一系列同两队），按本图归属累计
    const aName = entry.meta.teamAName;
    if (a === b) continue;
    const winnerName = a > b ? aName : entry.meta.teamBName;
    if (winnerName === series.teamAName) winsA += 1;
    else if (winnerName === series.teamBName) winsB += 1;
  }
  return { winsA, winsB };
}

function copyRawDemoUrl(url: string): void {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).catch(() => window.prompt('复制原始 demo 链接', url));
  } else {
    window.prompt('复制原始 demo 链接', url);
  }
}

export function SeriesWorkspace({
  series,
  entries,
  activeId,
  summaryMode,
  summary,
  onSelectMap,
  onShowSummary,
  children,
}: SeriesWorkspaceProps) {
  const score = seriesScore(series, entries);
  const sortedEntries = useMemo(
    () => (series.veto ? sortEntriesByVeto(entries, series.veto) : entries),
    [entries, series.veto],
  );
  return (
    <div className="stu-series">
      <header className="stu-series-head">
        <div className="stu-series-teams">
          <strong>{series.teamAName}</strong>
          {score && (
            <span className="stu-series-score">
              {score.winsA} : {score.winsB}
            </span>
          )}
          <strong>{series.teamBName}</strong>
        </div>
        <span className="stu-series-format">{series.format.toUpperCase()}</span>
      </header>

      {series.veto && (
        <details className="stu-series-bp">
          <summary>BP 流程</summary>
          <BpView veto={series.veto} matchUrl={series.matchUrl} />
        </details>
      )}

      {(series.rawDemoHint?.downloadUrl || series.matchUrl) && (
        <div className="stu-series-bp">
          <span className="stu-muted">原始 demo：</span>
          {series.rawDemoHint?.downloadUrl ? (
            <>
              <a href={series.rawDemoHint.downloadUrl} target="_blank" rel="noreferrer">
                {series.rawDemoHint.fileName ?? '下载链接'}
              </a>
              <button
                type="button"
                className="stu-button-sm"
                onClick={() => copyRawDemoUrl(series.rawDemoHint!.downloadUrl!)}
              >
                复制直链
              </button>
            </>
          ) : series.matchUrl ? (
            <a href={series.matchUrl} target="_blank" rel="noreferrer">
              打开 HLTV 来源页
            </a>
          ) : null}
        </div>
      )}

      <nav className="stu-series-tabs" aria-label="系列赛地图">
        <button
          type="button"
          className={summaryMode ? 'stu-series-tab stu-series-tab-active' : 'stu-series-tab'}
          onClick={onShowSummary}
        >
          系列汇总
        </button>
        {sortedEntries.map((entry, index) => {
          const badge = pickBadge(series, entry.meta.mapName);
          const active = !summaryMode && entry.id === activeId;
          return (
            <button
              key={entry.id}
              type="button"
              className={active ? 'stu-series-tab stu-series-tab-active' : 'stu-series-tab'}
              onClick={() => onSelectMap(entry.id)}
            >
              <span className="stu-series-tab-map">
                M{index + 1} · {mapDisplayName(entry.meta.mapName)}
              </span>
              <span className="stu-series-tab-score">
                {entry.meta.teamAScore ?? '—'}:{entry.meta.teamBScore ?? '—'}
              </span>
              {badge && <span className="stu-series-tab-badge">{badge}</span>}
            </button>
          );
        })}
      </nav>

      {summaryMode ? (
        <>
          {entries.some((entry) => !hasCurrentAnalysis(entry)) && (
            <p className="stu-muted">汇总仅包含当前可分析地图，已排除仅回放或待重建地图。</p>
          )}
          {entries.every((entry) => !hasCurrentAnalysis(entry)) ? (
            <p className="stu-muted">完成重新导出或分析重建后可汇总系列赛。</p>
          ) : (
            <SeriesSummaryPanel summary={summary} />
          )}
        </>
      ) : (
        children
      )}
    </div>
  );
}

function SeriesSummaryPanel({ summary }: { summary: SeriesSummary | null }) {
  if (!summary) return <div className="stu-loading">聚合系列赛各图数据…</div>;
  return (
    <div className="stu-series-summary">
      <div className="stu-card">
        <h3>各图比分</h3>
        <div className="stu-series-maps">
          {summary.maps.map((map) => (
            <div key={map.matchId} className="stu-series-map-row">
              <b>{mapDisplayName(map.mapName)}</b>
              <span>{map.scoreline}</span>
              <small>{map.winnerName ? `${map.winnerName} 胜` : '平'}</small>
            </div>
          ))}
        </div>
      </div>
      <div className="stu-card">
        <h3>跨图记分板（RR 回合加权）</h3>
        <table className="stu-mini-table">
          <thead>
            <tr>
              <th>选手</th>
              <th>队伍</th>
              <th className="stu-num">图</th>
              <th className="stu-num">K</th>
              <th className="stu-num">D</th>
              <th className="stu-num">A</th>
              <th className="stu-num">ADR</th>
              <th className="stu-num">KAST</th>
              <th className="stu-num">RR</th>
            </tr>
          </thead>
          <tbody>
            {summary.scoreboard.map((row) => (
              <tr key={row.playerKey}>
                <td>{row.name}</td>
                <td className="stu-muted">{row.teamName}</td>
                <td className="stu-num">{row.mapCount}</td>
                <td className="stu-num">{row.kills}</td>
                <td className="stu-num">{row.deaths}</td>
                <td className="stu-num">{row.assists}</td>
                <td className="stu-num">{row.adr.toFixed(1)}</td>
                <td className="stu-num">{row.kast.toFixed(1)}</td>
                <td className="stu-num">{row.rivalhubRR.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
