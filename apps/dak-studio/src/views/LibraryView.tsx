import { FileDown, Film, FolderOpen, Play, RefreshCw, Tag as TagIcon, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { isFactsStale } from '../lib/library';
import { entryDate, type StudioDemoEntry } from '../lib/demo-entry';
import { parseTags } from '../lib/tags';
import { EmptyState } from '@cs2dak/react';
import { EventManager } from '../components/EventManager';
import { LibraryMaintenance } from '../components/LibraryMaintenance';
import type { MatchesPageState } from '../lib/studio-page-state';
import type { BuiltinEvent } from '../lib/builtin-events';

export interface LibraryViewProps {
  mode: 'browse' | 'maintenance';
  state: MatchesPageState;
  onStateChange: (state: MatchesPageState) => void;
  entries: StudioDemoEntry[];
  importing: boolean;
  importTagsRaw: string;
  onImportTagsChange: (raw: string) => void;
  onImportFiles: (files: Iterable<File>, tags: string[]) => void;
  /** 桌面壳（pywebview）下提供：用原生对话框代替浏览器 file input */
  onNativeImport?: () => void;
  onNotice: (message: string) => void;
  onLibraryChanged: (entries: StudioDemoEntry[]) => void;
  onLoadBuiltin: (builtin: BuiltinEvent) => Promise<void> | void;
  onOpenDemo: (id: string) => void;
  onRemoveDemo: (id: string) => void;
  onUpdateTags: (id: string, tags: string[]) => void;
  onBulkUpdateTags: (ids: string[], add: string[], remove: string[]) => void;
  onLinkRawDemo?: (entry: StudioDemoEntry) => void;
  onWatchRawDemo?: (entry: StudioDemoEntry) => void;
  onReexportDemo: (entry: StudioDemoEntry) => void;
  /** 批量重新导出所有有原始 .dem 路径的条目。 */
  onReexportAll?: () => void;
  /** 批量重新导出选中条目（其中有原始 .dem 路径的）。 */
  onReexportSelected?: (ids: string[]) => void;
  /** 批量删除选中条目。 */
  onRemoveMany?: (ids: string[]) => void;
  /** 从已存 ZIP 重建单场 facts（不需原始 .dem）。 */
  onRebuildFacts: (id: string) => void;
  /** 重建所有旧口径（stale）facts。 */
  onRebuildStale?: () => void;
  /** 重建选中条目的 facts。 */
  onRebuildSelected?: (ids: string[]) => void;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatImportedAt(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LibraryView({
  mode,
  state,
  onStateChange,
  entries,
  importing,
  importTagsRaw,
  onImportTagsChange,
  onImportFiles,
  onNativeImport,
  onNotice,
  onLibraryChanged,
  onLoadBuiltin,
  onOpenDemo,
  onRemoveDemo,
  onUpdateTags,
  onBulkUpdateTags,
  onLinkRawDemo,
  onWatchRawDemo,
  onReexportDemo,
  onReexportAll,
  onReexportSelected,
  onRemoveMany,
  onRebuildFacts,
  onRebuildStale,
  onRebuildSelected,
}: LibraryViewProps) {
  const { search, mapFilter, tagFilter, serverFilter, dateFrom, dateTo } = state;
  const setSearch = (search: string) => onStateChange({ ...state, search });
  const setMapFilter = (mapFilter: string | null) => onStateChange({ ...state, mapFilter });
  const setTagFilter = (tagFilter: string | null) => onStateChange({ ...state, tagFilter });
  const setServerFilter = (serverFilter: string | null) =>
    onStateChange({ ...state, serverFilter });
  const setDateFrom = (dateFrom: string) => onStateChange({ ...state, dateFrom });
  const setDateTo = (dateTo: string) => onStateChange({ ...state, dateTo });
  const fileInput = useRef<HTMLInputElement>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const allTags = useMemo(
    () => [...new Set(entries.flatMap((entry) => entry.tags))].sort(),
    [entries],
  );
  const servers = useMemo(
    () =>
      [
        ...new Set(
          entries.map((entry) => entry.meta.serverName).filter((s): s is string => Boolean(s)),
        ),
      ].sort(),
    [entries],
  );

  const editTags = (entry: StudioDemoEntry) => {
    const raw = window.prompt(`编辑「${entry.fileName}」的标签（逗号分隔）`, entry.tags.join(', '));
    if (raw != null) onUpdateTags(entry.id, parseTags(raw));
  };

  const maps = useMemo(
    () => [...new Set(entries.map((entry) => entry.meta.mapName))].sort(),
    [entries],
  );
  const playerCount = useMemo(() => {
    // 粗略口径：同名队伍跨场重复不去重，仅作资料库规模提示
    return entries.reduce((sum, entry) => sum + entry.meta.playerCount, 0);
  }, [entries]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (mapFilter && entry.meta.mapName !== mapFilter) return false;
      if (tagFilter && !entry.tags.includes(tagFilter)) return false;
      if (serverFilter && entry.meta.serverName !== serverFilter) return false;
      if (dateFrom || dateTo) {
        const date = entryDate(entry);
        if (!date) return false;
        if (dateFrom && date < dateFrom) return false;
        if (dateTo && date > dateTo) return false;
      }
      if (!term) return true;
      return [
        entry.fileName,
        entry.meta.mapName,
        entry.meta.teamAName,
        entry.meta.teamBName,
        entry.meta.serverName ?? '',
        ...entry.tags,
      ]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [entries, search, mapFilter, tagFilter, serverFilter, dateFrom, dateTo]);

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0)
      onImportFiles(e.target.files, parseTags(importTagsRaw));
    e.target.value = '';
  };

  const selectedVisible = filtered.filter((entry) => selectedIds.has(entry.id));
  const allVisibleSelected =
    filtered.length > 0 && filtered.every((entry) => selectedIds.has(entry.id));
  const selectedTags = [...new Set(selectedVisible.flatMap((entry) => entry.tags))].sort();
  const selectedReexportable = entries.filter(
    (entry) => selectedIds.has(entry.id) && entry.sourceDemPath,
  ).length;
  const staleCount = useMemo(() => entries.filter(isFactsStale).length, [entries]);
  const selectedStale = entries.filter(
    (entry) => selectedIds.has(entry.id) && isFactsStale(entry),
  ).length;

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleVisible = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        filtered.forEach((entry) => next.delete(entry.id));
      } else {
        filtered.forEach((entry) => next.add(entry.id));
      }
      return next;
    });
  };

  const addBatchTags = () => {
    const raw = window.prompt(`给 ${selectedIds.size} 场 demo 添加标签（逗号分隔）`);
    const tags = parseTags(raw ?? '');
    if (tags.length > 0) onBulkUpdateTags([...selectedIds], tags, []);
  };

  const removeBatchTags = () => {
    const raw = window.prompt(
      `从 ${selectedIds.size} 场 demo 移除标签（逗号分隔）`,
      selectedTags.join(', '),
    );
    const tags = parseTags(raw ?? '');
    if (tags.length > 0) onBulkUpdateTags([...selectedIds], [], tags);
  };

  return (
    <div className="stu-view">
      <header className="stu-view-header">
        <div>
          <h1>{mode === 'browse' ? '比赛库' : '比赛库维护'}</h1>
          <p>
            导入 .dem（自动经 cs2df 转 v3 ZIP）或 cs2-demo-format/3.x
            ZIP，本地管理、检索并进入分析。支持拖拽到窗口任意位置。
          </p>
        </div>
        <div className="stu-header-actions">
          {mode === 'maintenance' && onRebuildStale && staleCount > 0 && (
            <button
              type="button"
              className="stu-button stu-button-ghost"
              onClick={onRebuildStale}
              disabled={importing}
              title="用当前分析口径，从已存 ZIP 重建所有旧口径 facts（无需原始 .dem）"
            >
              <RefreshCw size={15} /> 重建旧口径（{staleCount}）
            </button>
          )}
          {mode === 'maintenance' &&
            onReexportAll &&
            entries.some((entry) => entry.sourceDemPath) && (
              <button
                type="button"
                className="stu-button stu-button-ghost"
                onClick={onReexportAll}
                disabled={importing}
                title="逐场重新导出所有记录了原始 .dem 路径的条目（cs2df 升级后刷新数据）"
              >
                <FileDown size={15} /> 全部重新导出
              </button>
            )}
          <input
            className="stu-search stu-import-tags"
            type="text"
            placeholder="导入标签（逗号分隔，如：NJU 赛季3）"
            value={importTagsRaw}
            onChange={(e) => onImportTagsChange(e.target.value)}
            title="本次导入的 demo 都会附加这些标签"
          />
          {onNativeImport && (
            <button
              type="button"
              className="stu-button"
              onClick={onNativeImport}
              disabled={importing}
            >
              <FolderOpen size={15} /> {importing ? '导入中…' : '导入 demo'}
            </button>
          )}
          {!onNativeImport && (
            <>
              <button
                type="button"
                className="stu-button"
                disabled={importing}
                onClick={() => fileInput.current?.click()}
              >
                <FolderOpen size={15} /> {importing ? '导入中…' : '导入 demo'}
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".zip,.dem"
                multiple
                hidden
                onChange={onPick}
                disabled={importing}
              />
            </>
          )}
        </div>
      </header>

      {mode === 'maintenance' && (
        <LibraryMaintenance onNotice={onNotice} onLibraryChanged={onLibraryChanged} />
      )}
      {mode === 'maintenance' && (
        <EventManager
          entries={entries}
          onNotice={onNotice}
          onLibraryChanged={onLibraryChanged}
          onLoadBuiltin={onLoadBuiltin}
        />
      )}

      <div className="stu-stat-strip">
        <div className="stu-stat">
          <b>{entries.length}</b>
          <span>场次</span>
        </div>
        <div className="stu-stat">
          <b>{maps.length}</b>
          <span>地图</span>
        </div>
        <div className="stu-stat">
          <b>{entries.filter((entry) => entry.meta.hasReplay).length}</b>
          <span>含 2D 回放</span>
        </div>
        <div className="stu-stat">
          <b>{playerCount}</b>
          <span>选手人次</span>
        </div>
      </div>

      {entries.length > 0 && (
        <div className="stu-toolbar">
          {selectedIds.size > 0 ? (
            <>
              <span className="stu-bulk-count">{selectedIds.size} 场所选比赛</span>
              <button type="button" className="stu-button stu-button-ghost" onClick={addBatchTags}>
                添加标签
              </button>
              <button
                type="button"
                className="stu-button stu-button-ghost"
                onClick={removeBatchTags}
                disabled={selectedTags.length === 0}
              >
                移除标签
              </button>
              {onReexportSelected && (
                <button
                  type="button"
                  className="stu-button stu-button-ghost"
                  onClick={() => {
                    onReexportSelected([...selectedIds]);
                    setSelectedIds(new Set());
                  }}
                  disabled={importing || selectedReexportable === 0}
                  title={
                    selectedReexportable === 0
                      ? '选中条目都没有记录原始 .dem 路径'
                      : `重新导出选中且有原始路径的 ${selectedReexportable} 场`
                  }
                >
                  <FileDown size={15} /> 重新导出（{selectedReexportable}）
                </button>
              )}
              {onRebuildSelected && (
                <button
                  type="button"
                  className="stu-button stu-button-ghost"
                  onClick={() => {
                    onRebuildSelected([...selectedIds]);
                    setSelectedIds(new Set());
                  }}
                  disabled={importing}
                  title="从已存 ZIP 重建选中条目的 facts（无需原始 .dem）"
                >
                  <RefreshCw size={15} /> 重建 facts（{selectedIds.size}）
                  {selectedStale > 0 ? `· ${selectedStale} 旧` : ''}
                </button>
              )}
              {onRemoveMany && (
                <button
                  type="button"
                  className="stu-button stu-button-ghost stu-button-danger"
                  onClick={() => {
                    onRemoveMany([...selectedIds]);
                    setSelectedIds(new Set());
                  }}
                  disabled={importing}
                >
                  <Trash2 size={15} /> 删除（{selectedIds.size}）
                </button>
              )}
              <button
                type="button"
                className="stu-button stu-button-ghost"
                onClick={() => setSelectedIds(new Set())}
              >
                取消
              </button>
            </>
          ) : (
            <>
              <input
                className="stu-search"
                type="search"
                placeholder="搜索地图 / 队伍 / 文件名…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="stu-chip-row">
                <button
                  type="button"
                  className={mapFilter === null ? 'stu-chip stu-chip-active' : 'stu-chip'}
                  onClick={() => setMapFilter(null)}
                >
                  全部
                </button>
                {maps.map((map) => (
                  <button
                    key={map}
                    type="button"
                    className={mapFilter === map ? 'stu-chip stu-chip-active' : 'stu-chip'}
                    onClick={() => setMapFilter(mapFilter === map ? null : map)}
                  >
                    {map}
                  </button>
                ))}
              </div>
            </>
          )}
          {selectedIds.size === 0 && allTags.length > 0 && (
            <div className="stu-chip-row">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={tagFilter === tag ? 'stu-chip stu-chip-active' : 'stu-chip'}
                  onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                >
                  #{tag}
                </button>
              ))}
            </div>
          )}
          {selectedIds.size === 0 && servers.length > 0 && (
            <div className="stu-chip-row">
              <span className="stu-muted stu-chip-row-label">服务器</span>
              {servers.map((server) => (
                <button
                  key={server}
                  type="button"
                  className={serverFilter === server ? 'stu-chip stu-chip-active' : 'stu-chip'}
                  onClick={() => setServerFilter(serverFilter === server ? null : server)}
                  title={server}
                >
                  {server}
                </button>
              ))}
            </div>
          )}
          {selectedIds.size === 0 && (
            <div className="stu-chip-row">
              <span className="stu-muted stu-chip-row-label">日期</span>
              <span className="stu-date-pair">
                <input
                  className="stu-search stu-date-input"
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label="起始日期"
                />
                <span className="stu-muted">—</span>
                <input
                  className="stu-search stu-date-input"
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="结束日期"
                />
              </span>
              {(dateFrom || dateTo) && (
                <button
                  type="button"
                  className="stu-chip"
                  onClick={() => {
                    onStateChange({ ...state, dateFrom: '', dateTo: '' });
                  }}
                >
                  清除
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {entries.length === 0 ? (
        <EmptyState
          mark
          title="比赛库为空"
          hint="把 .dem 或 v3 ZIP 拖进窗口，或点右上角「导入 demo」。赛事目录可加载或导入赛事资源包。"
        />
      ) : (
        <div className="stu-table-wrap">
          <table className="stu-table">
            <thead>
              <tr>
                {mode === 'maintenance' && (
                  <th aria-label="选择">
                    <input type="checkbox" checked={allVisibleSelected} onChange={toggleVisible} />
                  </th>
                )}
                <th>地图</th>
                <th>对阵</th>
                <th>日期</th>
                <th>服务器</th>
                <th className="stu-num">回合</th>
                <th className="stu-num">时长</th>
                <th>回放</th>
                <th>导入时间</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => (
                <tr key={entry.id} onClick={() => onOpenDemo(entry.id)}>
                  {mode === 'maintenance' && (
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(entry.id)}
                        onChange={() => toggleSelected(entry.id)}
                        aria-label={`选择 ${entry.fileName}`}
                      />
                    </td>
                  )}
                  <td>
                    <span className="stu-map-badge">{entry.meta.mapName}</span>
                  </td>
                  <td>
                    <div className="stu-matchup">
                      <span>{entry.meta.teamAName}</span>
                      <b>
                        {entry.meta.teamAScore ?? '—'} : {entry.meta.teamBScore ?? '—'}
                      </b>
                      <span>{entry.meta.teamBName}</span>
                      {entry.tags.map((tag) => (
                        <span key={tag} className="stu-tag stu-tag-label">
                          #{tag}
                        </span>
                      ))}
                      {entry.analysisRestriction && (
                        <span className="stu-tag stu-tag-warn">仅回放，重新导出后分析</span>
                      )}
                      {isFactsStale(entry) && (
                        <span
                          className="stu-tag stu-tag-warn"
                          title="facts 为旧分析口径，可从 ZIP 重建"
                        >
                          旧口径
                        </span>
                      )}
                    </div>
                    <small className="stu-filename">{entry.fileName}</small>
                  </td>
                  <td className="stu-dim">{entryDate(entry) ?? '—'}</td>
                  <td className="stu-dim" title={entry.meta.serverName ?? undefined}>
                    {entry.meta.serverName ?? '—'}
                  </td>
                  <td className="stu-num">{entry.meta.roundCount}</td>
                  <td className="stu-num">{formatDuration(entry.meta.durationSeconds)}</td>
                  <td>
                    {entry.meta.hasReplay ? (
                      <span className="stu-tag stu-tag-ok">8Hz</span>
                    ) : (
                      <span className="stu-tag">无</span>
                    )}
                  </td>
                  <td className="stu-dim">{formatImportedAt(entry.importedAt)}</td>
                  <td className="stu-row-actions" onClick={(e) => e.stopPropagation()}>
                    {mode === 'maintenance' && (
                      <button
                        type="button"
                        className="stu-icon-button"
                        title="编辑标签"
                        onClick={() => editTags(entry)}
                      >
                        <TagIcon size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={
                        isFactsStale(entry)
                          ? 'stu-icon-button stu-icon-button-warn'
                          : 'stu-icon-button'
                      }
                      title="更新这场比赛的分析数据"
                      disabled={importing}
                      onClick={() => onRebuildFacts(entry.id)}
                    >
                      <RefreshCw size={14} />
                    </button>
                    {mode === 'maintenance' && (
                      <>
                        <button
                          type="button"
                          className="stu-icon-button"
                          title={
                            entry.sourceDemPath
                              ? '重新导出并替换（从 .dem）'
                              : '未记录原始 .dem 路径'
                          }
                          disabled={!entry.sourceDemPath || importing}
                          onClick={() => onReexportDemo(entry)}
                        >
                          <FileDown size={14} />
                        </button>
                        {onLinkRawDemo && (
                          <button
                            type="button"
                            className="stu-icon-button"
                            title={
                              entry.sourceDemPath
                                ? `重新关联原始 .dem：${entry.sourceDemPath}`
                                : '关联原始 .dem 路径'
                            }
                            disabled={importing}
                            onClick={() => onLinkRawDemo(entry)}
                          >
                            <FolderOpen size={14} />
                          </button>
                        )}
                      </>
                    )}
                    {onWatchRawDemo && (
                      <button
                        type="button"
                        className="stu-icon-button"
                        title={
                          entry.sourceDemPath ? '在 CS2 中播放原始 demo' : '未记录原始 .dem 路径'
                        }
                        disabled={!entry.sourceDemPath || importing}
                        onClick={() => onWatchRawDemo(entry)}
                      >
                        <Film size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="stu-icon-button"
                      title="打开工作台"
                      onClick={() => onOpenDemo(entry.id)}
                    >
                      <Play size={14} />
                    </button>
                    {mode === 'maintenance' && (
                      <button
                        type="button"
                        className="stu-icon-button stu-icon-button-danger"
                        title="从比赛库删除"
                        onClick={() => onRemoveDemo(entry.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={10} className="stu-dim" style={{ textAlign: 'center' }}>
                    没有匹配的 demo
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
