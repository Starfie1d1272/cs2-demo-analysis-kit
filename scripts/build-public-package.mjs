// Compile each public DAK package to ESM + .d.ts and copy static package assets.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageImports } from './lib/package-imports.mjs';

const requireFromPackage = createRequire(join(process.cwd(), 'package.json'));
rmSync('dist', { recursive: true, force: true });
const compiler = join(dirname(requireFromPackage.resolve('typescript/package.json')), 'bin/tsc');
execFileSync(process.execPath, [compiler, '-p', 'tsconfig.build.json'], { stdio: 'inherit' });

const files = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(directory, e.name)) : [join(directory, e.name)],
  );

for (const path of files('dist').filter((file) => /\.(js|d\.ts)$/.test(file))) {
  const source = readFileSync(path, 'utf8');
  const edits = [];
  for (const { specifier, start, end } of packageImports(source, path)) {
    if (specifier.startsWith('.') && !/\.(js|json|css)$/.test(specifier)) {
      const target = join(dirname(path), specifier);
      const suffix = existsSync(`${target}.js`)
        ? '.js'
        : existsSync(`${target}/index.js`)
          ? '/index.js'
          : null;
      if (!suffix) throw new Error(`${path}: unresolved emitted import ${specifier}`);
      edits.push([start, end, specifier + suffix]);
    }
  }
  if (!edits.length) continue;
  let output = source;
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0]))
    output = output.slice(0, start) + value + output.slice(end);
  writeFileSync(path, output);
}

if (existsSync('src/theme.css')) copyFileSync('src/theme.css', 'dist/theme.css');
if (JSON.parse(readFileSync('package.json', 'utf8')).name === '@cs2dak/react') {
  copyFileSync(
    fileURLToPath(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url)),
    'dist/THIRD-PARTY-NOTICES.md',
  );
  copyFileSync(
    fileURLToPath(new URL('./licenses/simpleheat.LICENSE', import.meta.url)),
    'dist/simpleheat.LICENSE',
  );
}
