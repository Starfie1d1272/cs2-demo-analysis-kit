import { useEffect, useState } from 'react';
import { EmptyState, ReplayViewer } from '@cs2dak/react';
import type { QaIssue } from '@cs2dak/contract';
import type { ReplayViewState } from '@cs2dak/presentation';
import { loadRawMatchReplay } from '../../lib/match-workspace-loader';
import { useStudioMapAssets } from '../../lib/radar-assets';

export function RestrictedMatchReplay({
  entryId,
  issues,
}: {
  entryId: string;
  issues: readonly QaIssue[];
}) {
  const [source, setSource] = useState<Awaited<ReturnType<typeof loadRawMatchReplay>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<ReplayViewState | null>(null);
  useEffect(() => {
    let active = true;
    void loadRawMatchReplay(entryId).then(
      (value) => {
        if (active) setSource(value);
      },
      (reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [entryId]);
  const assets = useStudioMapAssets(source?.map.name ?? '', {
    revision: source?.map.assetRevision,
  });
  return (
    <section className="dak-ws-main">
      <div className="stu-card" role="status">
        <strong>仅回放，重新导出后分析</strong>
        <p>回合结果或时序存在 {issues.length} 项问题，本场不参与统计和分析。</p>
        <details>
          <summary>查看数据问题</summary>
          <ul>
            {issues.map((issue, i) => (
              <li key={i}>
                {issue.message} ({issue.code})
              </li>
            ))}
          </ul>
        </details>
      </div>
      {error ? (
        <EmptyState variant="error" title="加载回放失败" hint={error} />
      ) : !source ? (
        <div className="stu-loading">读取回放…</div>
      ) : source.replay.available ? (
        <ReplayViewer
          replay={source.replay}
          map={source.map}
          state={state}
          onStateChange={setState}
          assetProvider={assets.provider}
          verifiedAssets={assets.verifiedAssets}
        />
      ) : (
        <EmptyState variant="insufficient" title="此导出包暂无回放数据" />
      )}
    </section>
  );
}
