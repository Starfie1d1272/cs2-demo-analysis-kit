import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileUp,
  Link2,
  LoaderCircle,
  Download,
  AlertCircle,
  ChevronRight,
} from 'lucide-react';
import {
  normalizeBaseUrl,
  normalizeDiagnostic,
  uploadDemo,
  type ExportPollSnapshot,
  type UploadUpdate,
  type RivalHubMatchCandidate,
} from '@cs2dak/rivalhub-upload';
import {
  client,
  delay,
  exportPolling,
  exportZip,
  uploadArchive,
  initializeNativeApiOnce,
  logDiagnostic,
  recordDiagnostic,
  native,
  type Connection,
  type DemoFile,
  type UpdateStatus,
} from './native';
import { explainError } from './errors';
import { completePairing } from './pairing';
import './style.css';

type Task = DemoFile &
  UploadUpdate & {
    error?: ReturnType<typeof explainError>;
    warning?: ReturnType<typeof explainError>;
  };
const labels = {
  waiting: '等待',
  parsing: '解析',
  matching: '匹配',
  selecting: '选择比赛',
  uploading: '上传',
  done: '已完成',
  needs_attention: '需要处理',
  unconfirmed: '待确认',
  failed: '失败',
};
const official = 'https://match.starfie1d.top';
export default function App() {
  const [connection, setConnection] = useState<Connection>({ baseUrl: '', connected: false });
  const [address, setAddress] = useState(official);
  const [editing, setEditing] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [pairingUrl, setPairingUrl] = useState('');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState<ReturnType<typeof explainError> | null>(null);
  const [ready, setReady] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [exportQueries, setExportQueries] = useState<ExportPollSnapshot[]>(() =>
    exportPolling.snapshots(),
  );
  const [busy, setBusy] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [choice, setChoice] = useState<{
    file: string;
    candidates: RivalHubMatchCandidate[];
  } | null>(null);
  const resolver = useRef<((candidate: RivalHubMatchCandidate | null) => void) | null>(null);
  const pairingGeneration = useRef(0);
  const pairingWork = useRef<Promise<void> | null>(null);
  const running = useRef(false);
  const initialized = useRef(false);
  const attempts = useRef(new Map<string, number>());
  const report = (error: unknown) => {
    const detail = explainError(error);
    setProblem(detail);
    void logDiagnostic(detail);
  };
  useEffect(() => {
    const init = () => {
      initializeNativeApiOnce(window.pywebview?.api, initialized, (api) => {
        setReady(true);
        void api
          .connection()
          .then((value) => {
            setConnection(value);
            setAddress(value.baseUrl || official);
          })
          .catch(report);
        void api
          .update_status()
          .then(setUpdateStatus)
          .catch(() => {
            /* Update status is optional diagnostics; never block normal startup. */
          });
      });
    };
    window.addEventListener('pywebviewready', init);
    init();
    return () => {
      window.removeEventListener('pywebviewready', init);
      pairingGeneration.current++;
    };
  }, []);
  useEffect(() => {
    if (
      !ready ||
      !updateStatus ||
      ![
        'checking',
        'available',
        'downloading',
        'verifying',
        'ready',
        'draining',
        'installing',
      ].includes(updateStatus.status)
    )
      return;
    const timer = window.setInterval(() => {
      void native()
        .update_status()
        .then(setUpdateStatus)
        .catch(() => {
          /* Keep previous visible state on transient bridge errors. */
        });
    }, 500);
    return () => window.clearInterval(timer);
  }, [ready, updateStatus]);
  useEffect(() => {
    const reported = new Map<string, string>();
    return exportPolling.subscribe(() => {
      const rows = exportPolling.snapshots();
      setExportQueries(rows);
      for (const row of rows)
        if (row.diagnostic && reported.get(row.jobId) !== JSON.stringify(row.diagnostic)) {
          reported.set(row.jobId, JSON.stringify(row.diagnostic));
          void recordDiagnostic(row.jobId, 'parse_unconfirmed', row.diagnostic);
        }
      for (const row of rows) if (!row.uncertain) reported.delete(row.jobId);
      for (const id of reported.keys())
        if (!rows.some((row) => row.jobId === id)) reported.delete(id);
    });
  }, []);
  async function connect() {
    const generation = ++pairingGeneration.current;
    const busyToken = `pairing-${generation}`;
    let busyHeld = false;
    setProblem(null);
    setPairing(true);
    setNotice('正在打开授权页面…');
    let finish!: () => void;
    const previousWork = pairingWork.current;
    pairingWork.current = new Promise<void>((resolve) => {
      finish = resolve;
    });
    try {
      if (ready) {
        busyHeld = await native().set_busy(true, busyToken);
        if (!busyHeld) {
          setNotice('程序正在准备安装更新，请等待重启完成后再连接。');
          return;
        }
      }
      // Finish an older native write/rollback before another attempt can use its credentials.
      await previousWork;
      if (generation !== pairingGeneration.current) return;
      const baseUrl = normalizeBaseUrl(address);
      await native().configure(baseUrl);
      if (generation !== pairingGeneration.current) return;
      const start = await client.startPairing();
      if (generation !== pairingGeneration.current) return;
      if (normalizeBaseUrl(start.authorizeUrl) !== baseUrl)
        throw new Error('PAIRING_URL：授权页面与连接的网站不一致');
      const expires = Date.parse(start.expiresAt);
      if (!Number.isFinite(expires)) throw new Error('PAIRING_EXPIRY：网站返回了无效的授权有效期');
      setPairingUrl(start.authorizeUrl);
      await native().open_website(start.authorizeUrl);
      if (generation !== pairingGeneration.current) return;
      setNotice('请在浏览器登录 RivalHub 并确认授权，然后回到这里。此窗口会自动继续。');
      while (generation === pairingGeneration.current) {
        if (Date.now() >= expires) throw new Error('PAIRING_EXPIRED：授权已过期，请重新连接');
        const poll = await client.pollPairing(start.pairingId, start.pollToken);
        if (generation !== pairingGeneration.current) return;
        if (poll.status === 'authorized' && poll.accessToken) {
          if (
            !(await completePairing(
              native(),
              () => client.events(),
              () => generation === pairingGeneration.current,
              baseUrl,
              start.pairingId,
              poll.accessToken,
            ))
          )
            return;
          setConnection({ baseUrl, connected: true, pairingId: start.pairingId });
          setEditing(false);
          setNotice('连接成功，可以选择 Demo 了。');
          return;
        }
        if (poll.status === 'expired') throw new Error('PAIRING_EXPIRED：授权已过期，请重新连接');
        await delay(1000);
      }
    } catch (error) {
      if (generation === pairingGeneration.current) report(error);
      else void logDiagnostic(error);
    } finally {
      finish();
      if (ready && busyHeld)
        void native()
          .set_busy(false, busyToken)
          .catch(() => {});
      if (generation === pairingGeneration.current) {
        setPairing(false);
        setPairingUrl('');
      }
    }
  }
  const patch = (id: string, update: Partial<Task>) =>
    setTasks((rows) => rows.map((row) => (row.id === id ? { ...row, ...update } : row)));
  async function run(files: Array<DemoFile & Partial<UploadUpdate>>) {
    if (running.current) return;
    running.current = true;
    const busyToken = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let busyHeld = false;
    setBusy(true);
    setProblem(null);
    try {
      busyHeld = await native().set_busy(true, busyToken);
      if (!busyHeld) {
        setNotice('程序正在准备安装更新，请等待重启完成后再上传。');
        return;
      }
      for (const file of files) {
        const attempt = (attempts.current.get(file.id) ?? 0) + 1;
        attempts.current.set(file.id, attempt);
        let stage = 'waiting';
        patch(file.id, {
          error: undefined,
          warning: undefined,
          archiveFailed: undefined,
          phase: 'waiting',
          message: '等待处理',
        });
        try {
          await uploadDemo({
            receipt: file.phase === 'unconfirmed' ? file.receipt : undefined,
            hash: () => {
              stage = 'hash';
              return native().hash_demo(file.id);
            },
            events: () => {
              stage = 'events';
              return client.events();
            },
            submit: (evidence, key) => {
              stage = 'submit';
              return client.submit(evidence as Parameters<typeof client.submit>[0], key);
            },
            uploadArchive: (args) => {
              stage = 'archive.upload';
              return uploadArchive(file.id, args);
            },
            exportZip: () => {
              stage = 'export';
              return exportZip(file.id, (message) => patch(file.id, { message }));
            },
            cleanup: async () => {
              if (!(await native().cleanup(file.id)))
                throw new Error('CLEANUP_FAILED：临时文件未能删除');
            },
            warning: (diagnostic) => {
              const detail = explainError(diagnostic, {
                stage: diagnostic.stage,
                fileId: file.id,
                attempt,
              });
              if (diagnostic.stage === 'cleanup') patch(file.id, { warning: detail });
              void recordDiagnostic(
                file.id,
                diagnostic.stage === 'cleanup' ? 'cleanup_warning' : 'diagnostic',
                detail,
              );
            },
            choose: (candidates) =>
              new Promise((resolve) => {
                resolver.current = resolve;
                setChoice({ file: file.name, candidates });
              }),
            update: (update) => {
              stage = update.phase;
              patch(file.id, update);
              void recordDiagnostic(
                file.id,
                update.phase,
                normalizeDiagnostic(
                  { message: update.message },
                  { stage, fileId: file.id, attempt },
                ),
              );
            },
          });
        } catch (error) {
          const detail = explainError(error, {
            stage: explainError(error).code === 'STATUS_UNCONFIRMED' ? 'confirmation' : stage,
            fileId: file.id,
            attempt,
          });
          const phase = detail.code === 'STATUS_UNCONFIRMED' ? 'unconfirmed' : 'failed';
          patch(file.id, { phase, message: detail.message, error: detail });
          await recordDiagnostic(file.id, phase, detail);
        }
      }
    } finally {
      setBusy(false);
      running.current = false;
      if (busyHeld)
        void native()
          .set_busy(false, busyToken)
          .catch(() => {});
    }
  }
  async function select() {
    try {
      const files = await native().select_demos();
      setTasks((rows) => [
        ...rows,
        ...files.map((file) => ({ ...file, phase: 'waiting' as const, message: '等待处理' })),
      ]);
      await run(files);
    } catch (error) {
      report(error);
    }
  }
  const act = (fn: () => Promise<unknown>) => void fn().catch(report);
  const choose = (candidate: RivalHubMatchCandidate | null) => {
    resolver.current?.(candidate);
    resolver.current = null;
    setChoice(null);
  };
  const showUpdateBanner =
    updateStatus !== null &&
    [
      'available',
      'downloading',
      'verifying',
      'ready',
      'draining',
      'installing',
      'failed',
      'unmanaged',
    ].includes(updateStatus.status);
  const updatePercent =
    updateStatus && updateStatus.totalBytes > 0
      ? Math.min(100, Math.round((updateStatus.downloadedBytes / updateStatus.totalBytes) * 100))
      : null;
  const connected = connection.connected && !editing;
  const done = tasks.filter((task) => task.phase === 'done').length;
  return (
    <div className="app">
      <header>
        <div className="wordmark">
          <span className="mark">R</span>
          <div>
            RivalHub <span className="product">DEMO UPLOADER</span>
          </div>
        </div>
        <span className={`connection ${connected ? 'online' : ''}`}>
          <i />
          {connected ? '已连接 RivalHub' : '尚未连接'}
        </span>
      </header>
      <main>
        <div className="intro">
          <div>
            <p className="eyebrow">RIVALHUB · 比赛数据上传</p>
            <h1>上传比赛 Demo</h1>
            <p className="lead">选择 Demo，匹配 RivalHub 比赛并提交赛后数据。</p>
          </div>
          <div className="steps">
            <div className={connected ? 'complete' : 'current'}>
              <b>{connected ? <Check size={15} /> : '1'}</b>
              <span>
                连接网站<small>登录并授权</small>
              </span>
            </div>
            <ChevronRight />
            <div className={connected ? 'current' : ''}>
              <b>2</b>
              <span>
                选择 Demo<small>可多选文件</small>
              </span>
            </div>
            <ChevronRight />
            <div>
              <b>3</b>
              <span>
                查看结果<small>查看上传状态</small>
              </span>
            </div>
          </div>
        </div>
        {!ready && (
          <aside className="preview">
            当前为界面预览。连接网站和选择文件请使用 RivalHub Demo Uploader 桌面程序。
          </aside>
        )}
        {showUpdateBanner && updateStatus && (
          <aside
            role={updateStatus.status === 'failed' ? 'alert' : 'status'}
            className={updateStatus.status === 'failed' ? 'error' : 'preview'}
          >
            <div>
              <strong>{updateStatus.message || `发现新版本 ${updateStatus.targetVersion}`}</strong>
              {updateStatus.status === 'downloading' && updatePercent !== null && (
                <p>下载进度：{updatePercent}%</p>
              )}
              {updateStatus.errorCode && <small>状态代码：{updateStatus.errorCode}</small>}
            </div>
            {updateStatus.canCancel && (
              <button
                className="text-button"
                onClick={() => act(async () => setUpdateStatus(await native().cancel_update()))}
              >
                取消本次更新
              </button>
            )}
            {updateStatus.canRetry && (
              <button
                className="text-button"
                onClick={() => act(async () => setUpdateStatus(await native().retry_update()))}
              >
                重试更新
              </button>
            )}
            {['failed', 'unmanaged'].includes(updateStatus.status) && (
              <button
                className="text-button"
                onClick={() => act(() => native().open_update_download())}
              >
                打开官方下载 <ExternalLink size={12} />
              </button>
            )}
          </aside>
        )}
        {problem && (
          <aside role="alert" className="error">
            <AlertCircle size={20} />
            <div>
              <strong>{problem.message}</strong>
              <p>{problem.action}</p>
              {problem.cause && <p>{problem.cause}</p>}
              {problem.requestId && <p>请求编号：{problem.requestId}</p>}
              <small>错误代码：{problem.code}</small>
            </div>
            {problem.code === 'CLIENT_UPDATE_REQUIRED' && (
              <>
                <button
                  className="text-button"
                  onClick={() => act(async () => setUpdateStatus(await native().check_update()))}
                >
                  检查更新
                </button>
                <button
                  className="text-button"
                  onClick={() => act(() => native().open_update_download())}
                >
                  打开官方下载 <ExternalLink size={12} />
                </button>
              </>
            )}
            <button className="text-button" onClick={() => setProblem(null)}>
              收起
            </button>
          </aside>
        )}
        <section className="connection-panel">
          <div className="section-icon">
            <Link2 size={22} />
          </div>
          {connected ? (
            <>
              <div className="connection-copy">
                <h2>网站已连接</h2>
                <p>{connection.baseUrl}</p>
              </div>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => act(() => native().open_website())}
              >
                打开网站 <ExternalLink size={14} />
              </button>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => {
                  setEditing(true);
                  setNotice('');
                }}
              >
                更换连接
              </button>
            </>
          ) : (
            <div className="connect-form">
              <h2>连接 RivalHub</h2>
              <p>点击连接，在浏览器登录并授权。本程序不会保存网站密码。</p>
              <label htmlFor="address">RivalHub 网站地址</label>
              <div className="input-row">
                <input
                  id="address"
                  type="url"
                  value={address}
                  disabled={pairing}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="https://你的赛事网站"
                />
                <button
                  className="primary"
                  disabled={!ready || pairing}
                  onClick={() => void connect()}
                >
                  {pairing ? <LoaderCircle className="spin" size={17} /> : <Link2 size={17} />}{' '}
                  {pairing ? '等待浏览器授权' : '连接 RivalHub'}
                </button>
              </div>
              {notice && (
                <p role="status" className="notice">
                  {notice}
                </p>
              )}
              {pairingUrl && (
                <button
                  className="text-button"
                  onClick={() => act(() => native().open_website(pairingUrl))}
                >
                  重新打开授权页面 <ExternalLink size={13} />
                </button>
              )}
              {pairing && (
                <button
                  className="text-button"
                  onClick={() => {
                    pairingGeneration.current++;
                    setPairing(false);
                    setPairingUrl('');
                    setNotice('已取消，请重新连接。');
                  }}
                >
                  取消等待
                </button>
              )}
              {editing && !pairing && (
                <button
                  className="text-button"
                  onClick={() =>
                    act(async () => {
                      await native().configure(connection.baseUrl);
                      setEditing(false);
                    })
                  }
                >
                  返回当前连接
                </button>
              )}
            </div>
          )}
        </section>
        <section className="upload-panel">
          <div>
            <h2>选择 Demo 文件</h2>
            <p>
              选择已录制完成的 <code>.dem</code> 或已导出的 Research <code>.zip</code>
              。可一次选择多场，程序会逐场处理和上传。
            </p>
          </div>
          <button
            className="primary"
            disabled={!ready || !connected || busy || pairing}
            onClick={() => void select()}
          >
            {busy ? <LoaderCircle size={19} className="spin" /> : <FileUp size={19} />}{' '}
            {busy ? '正在处理队列' : '选择 Demo'}
          </button>
        </section>
        {exportQueries.map((query) => (
          <aside className="preview" role="status" key={query.jobId}>
            <p>{query.message}</p>
            <p>
              解析任务 {query.jobId} · 阶段 {query.stage} · 最后进度{' '}
              {query.progress === null ? '未知' : `${Math.round(query.progress * 100)}%`}
            </p>
            {query.uncertain && (
              <>
                <button className="secondary" onClick={() => exportPolling.recheck(query.jobId)}>
                  重查此任务状态
                </button>
                <p>只查询现有任务；等待期间保留解析结果，不会重新解析或提交。</p>
                {query.diagnostic?.cause && <p>{query.diagnostic.cause}</p>}
              </>
            )}
          </aside>
        ))}
        <section className="queue">
          <div className="queue-title">
            <h2>
              本次任务 <span>{tasks.length}</span>
            </h2>
            <span>{tasks.length ? `${done} 场已完成` : '还没有选择文件'}</span>
          </div>
          {!tasks.length ? (
            <div className="empty">
              <FileUp size={32} />
              <h3>{connected ? '暂无上传任务' : '请先连接 RivalHub'}</h3>
              <p>
                请先连接 RivalHub，再选择一份或多份 .dem 或 Research .zip
                文件。存在多个候选比赛时，请从列表中选择对应场次。
              </p>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Demo / 对应比赛</th>
                  <th>状态</th>
                  <th>结果与操作</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task.id}>
                    <td>
                      <strong className="filename">{task.name}</strong>
                      <p>{task.match ?? '等待识别队伍和地图'}</p>
                      <small className="diagnostic">诊断编号 {task.id}</small>
                    </td>
                    <td>
                      <span
                        className={`badge ${task.phase === 'unconfirmed' ? 'needs_attention' : task.phase}`}
                      >
                        {labels[task.phase]}
                      </span>
                    </td>
                    <td>
                      <p className={task.archiveFailed ? 'action' : 'result'} role="status">
                        {task.message}
                      </p>
                      {task.warning && (
                        <p role="alert" className="action">
                          临时文件清理未完成：{task.warning.message}。请导出日志交给管理员。
                        </p>
                      )}
                      {task.error && <p className="action">{task.error.action}</p>}
                      {task.phase === 'needs_attention' && (
                        <p className="action">
                          请在 RivalHub 对应赛事核对选手名单、地图与比分，并按网站提示处理。
                        </p>
                      )}
                      {task.target && (
                        <small>
                          {task.target.series.teamAName} vs {task.target.series.teamBName} · 第{' '}
                          {task.target.map.order} 图
                        </small>
                      )}
                      {['failed', 'unconfirmed'].includes(task.phase) && (
                        <div className="row-actions">
                          {task.error?.code === 'CLIENT_UPDATE_REQUIRED' && (
                            <>
                              <button
                                className="text-button"
                                onClick={() =>
                                  act(async () => setUpdateStatus(await native().check_update()))
                                }
                              >
                                检查更新
                              </button>
                              <button
                                className="text-button"
                                onClick={() => act(() => native().open_update_download())}
                              >
                                打开官方下载 <ExternalLink size={12} />
                              </button>
                            </>
                          )}
                          {task.error &&
                            (task.error.status !== undefined ||
                              task.error.code.startsWith('HTTP_') ||
                              task.error.code.startsWith('TARGET') ||
                              task.error.code === 'STATUS_UNCONFIRMED') && (
                              <button
                                className="text-button"
                                onClick={() => act(() => native().open_website())}
                              >
                                打开 RivalHub <ExternalLink size={12} />
                              </button>
                            )}
                          <button
                            className="text-button"
                            disabled={busy || !connected}
                            onClick={() => void run([task])}
                          >
                            {task.phase === 'unconfirmed' ? '仅刷新状态' : '重试此项'}
                          </button>
                        </div>
                      )}
                      {task.archiveFailed && (
                        <div className="row-actions">
                          <button
                            className="text-button"
                            disabled={busy || !connected}
                            onClick={() => void run([task])}
                          >
                            补传数据包
                          </button>
                        </div>
                      )}
                      {task.phase === 'needs_attention' && (
                        <button
                          className="text-button"
                          onClick={() => act(() => native().open_website())}
                        >
                          在 RivalHub 处理 <ExternalLink size={12} />
                        </button>
                      )}
                      {task.error && (
                        <details>
                          <summary>错误详情 · {task.error.code}</summary>
                          <pre>
                            {task.error.message}
                            {task.error.cause && `\n原因：${task.error.cause}`}
                            {task.error.requestId && `\n请求编号：${task.error.requestId}`}
                            {task.error.status !== undefined && `\nHTTP：${task.error.status}`}
                          </pre>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <footer>
          <p>
            遇到问题时，按错误提示检查比赛或连接；需要协助时，截图并附上诊断编号和日志。
            <br />
            <span>Demo 只在本机解析；临时解析文件在处理结束后删除。</span>
          </p>
          <button
            className="secondary"
            disabled={!ready}
            onClick={() =>
              act(async () => {
                if (await native().export_logs()) setNotice('日志已导出，可发送给管理员。');
              })
            }
          >
            <Download size={15} /> 导出诊断日志
          </button>
        </footer>
        {notice && connected && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
      </main>
      {choice && (
        <div className="overlay">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="choice-title"
            className="dialog"
          >
            <p className="eyebrow">需要你确认一次</p>
            <h2 id="choice-title">请选择对应的 RivalHub 比赛</h2>
            <p>{choice.file}</p>
            <div className="candidates">
              {choice.candidates.map((candidate) => (
                <button
                  autoFocus={candidate === choice.candidates[0]}
                  key={candidate.map.id}
                  onClick={() => choose(candidate)}
                >
                  <strong>
                    {candidate.series.teamAName} vs {candidate.series.teamBName}
                  </strong>
                  <span>
                    {candidate.series.stageKey} · {candidate.map.mapName} · 第 {candidate.map.order}{' '}
                    图 · {candidate.map.scoreA ?? '—'} : {candidate.map.scoreB ?? '—'}
                  </span>
                  <small>
                    {candidate.series.completedAt?.slice(0, 10) ?? '日期待确认'} · 比赛编号{' '}
                    {candidate.series.id}
                  </small>
                </button>
              ))}
            </div>
            <button className="secondary" onClick={() => choose(null)}>
              跳过此项，继续下一场
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
