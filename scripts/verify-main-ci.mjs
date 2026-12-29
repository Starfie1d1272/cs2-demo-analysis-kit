import { execFileSync } from 'node:child_process';

const repository = process.env.GITHUB_REPOSITORY ?? '';
const sha = process.argv[2] ?? '';
if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^[a-f0-9]{40}$/.test(sha)) {
  throw new Error('Expected a repository and the exact main commit SHA');
}

function api(endpoint) {
  return JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' }));
}

// Read the latest exact push run, not a PR check or an earlier successful attempt.
const { workflow_runs: runs } = api(
  `repos/${repository}/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`,
);
const run = runs[0];
if (
  !run ||
  run.head_sha !== sha ||
  run.head_repository?.full_name !== repository ||
  run.head_branch !== 'main' ||
  run.event !== 'push' ||
  run.path !== '.github/workflows/ci.yml' ||
  run.status !== 'completed' ||
  run.conclusion !== 'success'
) {
  throw new Error(`Missing successful exact main CI for ${sha}`);
}

// A version bump hits package.json. Both TypeScript jobs must run; the
// workflow can conclude success even when a job was skipped.
const { jobs } = api(
  `repos/${repository}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
);
const passed = new Set(jobs.filter((job) => job.conclusion === 'success').map((job) => job.name));
for (const name of [
  'TypeScript (typecheck · fast tests · build)',
  'TypeScript (integration tests)',
]) {
  if (!passed.has(name)) throw new Error(`Exact main CI ${run.id} did not pass ${name}`);
}

console.log(`Verified exact main CI ${run.html_url} for ${sha}`);
