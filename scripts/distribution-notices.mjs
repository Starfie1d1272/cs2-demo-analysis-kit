import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CS2DF_EXACT_VERSION } from './fetch-cs2df-bin.mjs';

const UPSTREAM_LICENSES = [
  {
    name: 'cs2-demo-format',
    license: 'cs2-demo-format.LICENSE',
    licenseSha256: 'b0aa7086ca919451b7ec7e7ef8b2f4b4de354770bda77e1e830b734aa9798def',
    licenseSource: 'https://github.com/Starfie1d1272/cs2-demo-format/blob/main/LICENSE',
  },
  {
    name: '@rivalhub/rival-rating',
    license: 'rival-rating.LICENSE',
    licenseSha256: 'b0aa7086ca919451b7ec7e7ef8b2f4b4de354770bda77e1e830b734aa9798def',
    licenseSource: 'https://github.com/Starfie1d1272/rival-rating/blob/main/LICENSE',
  },
];

function readPackageDependencyVersion(manifestPath, dependency) {
  const manifest = JSON.parse(readFileSync(new URL(manifestPath, import.meta.url), 'utf8'));
  const version = manifest.dependencies?.[dependency] ?? manifest.devDependencies?.[dependency];
  assert.ok(version, `missing declared version for ${dependency} in ${manifestPath}`);
  return version;
}

/** Original license bytes are assets, not comments subject to bundle minification. */
export function desktopNoticeAssets(includeSimpleheat = false) {
  const notice = readFileSync(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url), 'utf8');
  const assets = [{ fileName: 'THIRD-PARTY-NOTICES.md', source: notice }];
  const provenance = {
    nativeCs2df: {
      name: 'cs2df',
      version: CS2DF_EXACT_VERSION,
      license: 'cs2-demo-format.LICENSE',
      licenseSource: 'https://github.com/Starfie1d1272/cs2-demo-format/blob/main/LICENSE',
    },
    packages: {},
  };

  for (const entry of UPSTREAM_LICENSES) {
    const source = readFileSync(new URL(`./licenses/${entry.license}`, import.meta.url), 'utf8');
    assert.equal(createHash('sha256').update(source).digest('hex'), entry.licenseSha256);
    assert.ok(notice.includes(source), `missing full ${entry.license} in third-party notices`);
    assets.push({ fileName: entry.license, source });

    const manifestPath =
      entry.name === 'cs2-demo-format'
        ? '../packages/contract/package.json'
        : '../packages/rating/package.json';
    provenance.packages[entry.name] = {
      version: readPackageDependencyVersion(manifestPath, entry.name),
      license: entry.license,
      licenseSha256: entry.licenseSha256,
      licenseSource: entry.licenseSource,
    };
  }

  if (includeSimpleheat) {
    const source = readFileSync(new URL('./licenses/simpleheat.LICENSE', import.meta.url), 'utf8');
    assert.equal(
      createHash('sha256').update(source).digest('hex'),
      '756d6c334c9289a7b8e563cad0be32ab425cd35303d491789ab1adb9fbcef847',
    );
    assert.ok(notice.includes(source));
    assets.push({ fileName: 'simpleheat.LICENSE', source });
  }

  assets.push({
    fileName: 'upstream-license-provenance.json',
    source: JSON.stringify(provenance, null, 2) + '\n',
  });
  return assets;
}
