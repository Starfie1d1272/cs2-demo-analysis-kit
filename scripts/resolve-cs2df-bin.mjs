import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CS2DF_RELEASE_TAG, CS2DF_SUPPORTED_MAJORS } from './fetch-cs2df-bin.mjs';

const SUPPORTED_VERSIONS = CS2DF_SUPPORTED_MAJORS.map((major) => `${major}.x`).join(' / ');

function verifyCs2dfVersion(binPath) {
  let version;
  try {
    version = execFileSync(binPath, ['--version'], { encoding: 'utf8', timeout: 10_000 }).trim();
  } catch (err) {
    throw new Error(`错误：无法执行 cs2df --version（${binPath}）：${err.message}`);
  }
  const match = /^cs2df ([0-9]+)\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?$/.exec(version);
  if (!match || !CS2DF_SUPPORTED_MAJORS.includes(Number(match[1]))) {
    throw new Error(
      `错误：需要 cs2df ${SUPPORTED_VERSIONS} 原生二进制，当前为：${version || 'unknown'}（${binPath}）`,
    );
  }
  return binPath;
}

function findOnPath(name) {
  try {
    return execFileSync('which', [name], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

export function resolveCs2dfBin() {
  const envBin = process.env.CS2DF_BIN?.trim();
  if (envBin) {
    const binPath = existsSync(envBin) ? resolve(envBin) : findOnPath(envBin);
    if (!binPath) throw new Error(`错误：CS2DF_BIN 不可用：${envBin}`);
    return verifyCs2dfVersion(binPath);
  }
  const found = findOnPath('cs2df');
  if (found) return verifyCs2dfVersion(found);
  throw new Error(
    `错误：未找到原生 cs2df ${SUPPORTED_VERSIONS} 二进制（已检查 CS2DF_BIN 与 PATH）。\n` +
      '请下载对应平台产物并加入 PATH 或设置 CS2DF_BIN：\n' +
      `https://github.com/Starfie1d1272/cs2-demo-format/releases/tag/${CS2DF_RELEASE_TAG}`,
  );
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(resolveCs2dfBin());
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
