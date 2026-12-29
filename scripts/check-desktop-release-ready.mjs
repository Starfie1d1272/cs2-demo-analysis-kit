#!/usr/bin/env node
// Desktop release preflight: the root version must be canonical, every synced target must
// already match it, and CHANGELOG.md must carry non-empty notes the release build can extract.
// Also owns the auto-release decision so the workflow and its tests share one implementation.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planVersionSync } from './sync-version.mjs';

const CANONICAL_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parseSemver(value) {
  const match = /^\s*v?(\d+)\.(\d+)\.(\d+)\s*$/.exec(String(value ?? ''));
  if (!match) throw new Error(`不是合法的 x.y.z 版本：${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(a, b) {
  const left = parseSemver(a);
  const right = parseSemver(b);
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
  }
  return 0;
}

export function evaluateAutoReleaseDecision({ prevVersion, nextVersion, existingTagSha, headSha }) {
  if (prevVersion && compareSemver(nextVersion, prevVersion) <= 0) {
    return { shouldRelease: false, reason: 'version-not-bumped' };
  }
  if (!existingTagSha) return { shouldRelease: true, action: 'create-tag' };
  if (existingTagSha === headSha) return { shouldRelease: true, action: 'reuse-tag' };
  return { shouldRelease: false, error: true, reason: 'tag-points-to-different-commit' };
}

function readChangelogNotes(root, version) {
  const lines = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start === -1) return { found: false, hasNotes: false };
  const body = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (lines[index].startsWith('## [')) break;
    body.push(lines[index]);
  }
  return { found: true, hasNotes: body.join('\n').trim().length > 0 };
}

export function checkDesktopReleaseReady(root, expectedVersion) {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const problems = [];

  if (typeof version !== 'string' || !CANONICAL_VERSION.test(version)) {
    return {
      ok: false,
      version,
      unsynced: [],
      changelog: { found: false, hasNotes: false },
      problems: [`根 package.json version 不是 canonical SemVer：${version}`],
    };
  }

  if (expectedVersion !== undefined && expectedVersion !== version) {
    problems.push(`根 package.json version 为 ${version}，与期望 ${expectedVersion} 不一致`);
  }

  const unsynced = planVersionSync(root, version).map((edit) => edit.rel.replaceAll('\\', '/'));
  if (unsynced.length > 0) {
    problems.push(`以下文件尚未同步到 ${version}：${unsynced.join(', ')}`);
  }

  const changelog = readChangelogNotes(root, version);
  if (!changelog.found) {
    problems.push(`CHANGELOG.md 缺少 ## [${version}] 版本段`);
  } else if (!changelog.hasNotes) {
    problems.push(`CHANGELOG.md 的 ## [${version}] 版本段没有非空变更说明`);
  }

  return { ok: problems.length === 0, version, unsynced, changelog, problems };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (!argv[index].startsWith('--')) continue;
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      args[argv[index].slice(2)] = true;
    } else {
      args[argv[index].slice(2)] = next;
      index += 1;
    }
  }
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const args = parseArgs(process.argv.slice(2));
  try {
    if ('auto-release-decision' in args) {
      const decision = evaluateAutoReleaseDecision({
        prevVersion: args['prev-version'],
        nextVersion: args['next-version'],
        existingTagSha: args['existing-tag-sha'],
        headSha: args['head-sha'],
      });
      console.log(JSON.stringify(decision));
      if (decision.error) {
        console.error(`拒绝自动发版：${decision.reason}`);
        process.exitCode = 1;
      }
    } else {
      const result = checkDesktopReleaseReady(
        root,
        typeof args.version === 'string' ? args.version : undefined,
      );
      if (result.ok) {
        console.log(`桌面发版就绪：v${result.version} 已同步，CHANGELOG.md 版本段完整。`);
      } else {
        for (const problem of result.problems) console.error(problem);
        process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
