import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allowedDependencies, checkBoundaries, checkImport } from './check-package-boundaries.mjs';
import { packageImports } from './lib/package-imports.mjs';

const imports = code => packageImports(code, 'fixture.ts');
const check = (owner, code, dependencies = []) => {
  for (const imported of imports(code)) checkImport(owner, imported, new Set(dependencies), `/fixture/packages/${owner}/src/file.ts`, '/fixture/packages');
};
test('actual production manifests and source graph', () => checkBoundaries());
test('forbidden edges include type, re-export, require and dynamic imports', () => {
  for (const code of [
    "import type { X } from '@cs2dak/presentation';",
    "export { X } from '@cs2dak/react';",
    "const x = import('@cs2dak/cohort');",
    "const x = require('@cs2dak/cohort');",
    "type X = import('@cs2dak/react').X;",
  ]) assert.throws(() => check('core', code, ['@cs2dak/presentation', '@cs2dak/react', '@cs2dak/cohort']), /forbidden edge/);
});
test('Core can adapt and collect frozen Stats facts', () => {
  check('core', "import type { MapRoundFacts, RoundFact, ManAdvantageCounts, PerformanceMapFacts, RatioSample } from '@cs2-toolkit/stats';", ['@cs2-toolkit/stats']);
  check('core', "import { collectRoundStats } from '@cs2-toolkit/stats';", ['@cs2-toolkit/stats']);
});
test('contract may import ZIP-free schemas, consumer and model, never parser', () => {
  check('contract', "import { parseDemoFile } from 'cs2-demo-format/consumer';", ['cs2-demo-format']);
  assert.throws(() => check('demo-io', "import { normalizeDemoPackage } from '@cs2dak/core';", ['@cs2dak/core']), /forbidden edge/);
  check('contract', "import { manifestSchema } from 'cs2-demo-format';", ['cs2-demo-format']);
  check('contract', "import { createDemoModel } from 'cs2-demo-format/model';", ['cs2-demo-format']);
  assert.throws(
    () => check('contract', "import { parseDemoPackage } from 'cs2-demo-format/parser';", ['cs2-demo-format']),
    /ZIP-free cs2-demo-format/,
  );
  assert.throws(
    () => check('core', "import { parseDemoPackage } from 'cs2-demo-format/parser';", ['cs2-demo-format']),
    /ZIP-free cs2-demo-format/,
  );
});
test('consumer declaration does not permit undeclared deps or cross-package source paths', () => {
  assert.throws(() => check('react', "import { X } from '@cs2dak/maps/calibration';"), /undeclared dependency/);
  assert.throws(() => check('maps', "import { X } from '../../core/src/index.js';"), /cross-package relative import/);
  assert.throws(() => check('react', "import { x } from 'node:fs';"), /Node dependency forbidden/);
});
test('syntax inventory ignores comments/strings and rejects computed dependency escapes', () => {
  assert.equal(imports(`// import { X } from '@cs2dak/core';\nconst text = "import('bad')";`).length, 0);
  assert.throws(() => imports('const x = import(packageName);'), /nonliteral module dependency/);
});

test('manifest-only reverse edges cannot bypass source graph', () => {
  const root = mkdtempSync(join(tmpdir(), 'dak-boundary-fixture-'));
  try {
    for (const name of Object.keys(allowedDependencies)) {
      const directory = join(root, 'packages', name);
      mkdirSync(join(directory, 'src'), { recursive: true });
      writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: `@cs2dak/${name}` }));
    }
    for (const [owner, dependency] of [['core', '@cs2dak/presentation'], ['cohort', '@cs2dak/react'], ['react', '@cs2dak/core']]) {
      const manifest = join(root, 'packages', owner, 'package.json');
      writeFileSync(manifest, JSON.stringify({ dependencies: { [dependency]: '*' } }));
      assert.throws(() => checkBoundaries(root), /forbidden manifest dependency/);
      writeFileSync(manifest, '{}');
    }
    assert.throws(() => check('core', "import { x } from './helper.test.js';"), /production import of test/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Windows relative imports retain same-package ownership and reject escapes', async () => {
  const { win32 } = await import('node:path');
  const { isWithin } = await import('./lib/package-files.mjs');
  const file = 'C:\\repo\\packages\\maps\\src\\index.ts';
  const declared = new Set();
  const verify = specifier => checkImport('maps', { specifier, typeOnly: false }, declared, file, 'C:\\repo\\packages', win32);
  verify('./geometry.js');
  verify('../map-nav/de_ancient.nav.json');
  assert.throws(() => verify('../../core/src/index.js'), /cross-package relative import/);
  assert.throws(() => verify('../../../apps/app/src/index.js'), /cross-package relative import/);
  assert.equal(isWithin('C:\\repo\\consumer', 'C:\\repo\\consumer-old\\file.js', win32), false);
  assert.equal(isWithin('C:\\repo\\consumer', 'D:\\repo\\consumer\\file.js', win32), false);
});
test('test fixture helpers cannot enter published tarballs or production imports', async () => {
  const { isPublishableFile } = await import('./lib/package-files.mjs');
  for (const file of ['dist/test-fixtures.js', 'dist/test-fixtures.d.ts', 'dist\\test-fixtures.js', 'dist/__tests__/helper.js', 'dist/index.test.d.ts', 'src/index.ts']) {
    assert.equal(isPublishableFile(file), false, file);
  }
  assert.equal(isPublishableFile('map-zones/de_ancient.json'), true);
  assert.throws(() => check('presentation', "import { x } from './test-fixtures';"), /production import of test/);
});
