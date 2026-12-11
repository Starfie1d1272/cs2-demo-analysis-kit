#!/usr/bin/env node
// Desktop release preflight: the root version must be canonical, every synced target must
// already match it, and CHANGELOG.md must carry non-empty notes the release build can extract.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planVersionSync } from './sync-version.mjs';

const CANONICAL_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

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

  const unsynced = planVersionSync(root, version).map((edit) => edit.rel);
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const flag = process.argv.indexOf('--version');
  const expectedVersion = flag === -1 ? undefined : process.argv[flag + 1];
  try {
    const result = checkDesktopReleaseReady(root, expectedVersion);
    if (result.ok) {
      console.log(`桌面发版就绪：v${result.version} 已同步，CHANGELOG.md 版本段完整。`);
    } else {
      for (const problem of result.problems) console.error(problem);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
