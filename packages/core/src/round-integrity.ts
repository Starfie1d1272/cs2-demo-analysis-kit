import { createDemoModel, type DemoPackage, type QaIssue } from '@cs2dak/contract';

type RoundSource = Pick<DemoPackage, 'manifest' | 'rounds'>;

/** Inspect only result/round metadata through the official format model. Replay bytes stay intact. */
export function roundResultIssues(pkg: RoundSource): QaIssue[] {
  const model = createDemoModel(pkg.manifest, { rounds: pkg.rounds });
  return model.issues().map((issue) => {
    const sourceIndex = /^\[(\d+)\]/.exec(issue.path)?.[1];
    const round = sourceIndex === undefined ? undefined : pkg.rounds[Number(sourceIndex)];
    return {
      severity: 'error',
      code: `rounds.${issue.code === 'side_mismatch' ? 'winner_side_mismatch' : issue.code}`,
      path: `${issue.key}${issue.path}`,
      message: round ? `Round ${round.roundNumber}: ${issue.message}` : issue.message,
    };
  });
}

export class UntrustedRoundResultsError extends Error {
  readonly code = 'ROUND_RESULTS_UNTRUSTED';
  constructor(readonly issues: readonly QaIssue[]) {
    super(
      `回合结果或时序不一致，需重新导出后分析（${issues.length} 项：${[...new Set(issues.map((issue) => issue.code))].join(', ')}）`,
    );
    this.name = 'UntrustedRoundResultsError';
  }
}

/** A bad round result can contaminate adjacent results. Never silently aggregate a partial match. */
export function assertTrustedRoundResults(pkg: RoundSource): void {
  const issues = roundResultIssues(pkg);
  if (issues.length) throw new UntrustedRoundResultsError(issues);
}
