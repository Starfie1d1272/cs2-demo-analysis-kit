#!/usr/bin/env node
// 生成 DAK Studio Windows 完整运行时的 latest-v2.json。
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';

const OWNER_REPO = 'Starfie1d1272/cs2-demo-analysis-kit';
const R2_BASE = 'https://dakupdate.starfie1d.top';

const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes-file');
const notes = notesIdx >= 0 ? readFileSync(args.splice(notesIdx, 2)[1], 'utf8').trim() : undefined;
const installerIdx = args.indexOf('--windows-installer');
const installerPath = installerIdx >= 0 ? args.splice(installerIdx, 2)[1] : undefined;
const [version, zipPath, outArg] = args;

if (!version || !zipPath || args.length > 3) {
  console.error(
    '用法: gen-update-manifest.mjs <version> <windows-zip> [out.json] [--notes-file FILE] [--windows-installer FILE]',
  );
  process.exit(1);
}

const ver = version.replace(/^v/, '');
const name = basename(zipPath);
const githubUrl = `https://github.com/${OWNER_REPO}/releases/download/v${ver}/${name}`;
const manifest = {
  schemaVersion: 'cs2-demo-analysis-kit/update-2',
  version: ver,
  channel: 'stable',
  notes,
  publishedAt: new Date().toISOString(),
  assets: {
    windows: {
      name,
      size: statSync(zipPath).size,
      sha256: createHash('sha256').update(readFileSync(zipPath)).digest('hex'),
      urls: [
        `${R2_BASE}/releases/v${ver}/${name}`,
        githubUrl,
        `https://ghfast.top/${githubUrl}`,
        `https://gh-proxy.com/${githubUrl}`,
        `https://ghproxy.net/${githubUrl}`,
      ],
    },
  },
};

if (installerPath) {
  const installer = basename(installerPath);
  if (installer !== `DAK-Studio-Setup-${ver}.exe`) throw new Error('Wrong Studio installer name');
  const github = `https://github.com/${OWNER_REPO}/releases/download/v${ver}/${installer}`;
  manifest.assets.windowsInstaller = {
    platform: 'windows-x64',
    name: installer,
    size: statSync(installerPath).size,
    sha256: createHash('sha256').update(readFileSync(installerPath)).digest('hex'),
    urls: [`${R2_BASE}/releases/v${ver}/${installer}`, github],
  };
}

const out = outArg || join(dirname(zipPath), 'latest-v2.json');
writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
console.error(`wrote ${out} (windows)`);
