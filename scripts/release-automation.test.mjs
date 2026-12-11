import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkDesktopReleaseReady } from "./check-desktop-release-ready.mjs";
import { CS2DF_EXACT_VERSION, CS2DF_RELEASE_TAG } from "./fetch-cs2df-bin.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = "1.2.3";

function write(root, rel, content) {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function makeFixture(t, { drift = null, withChangelog = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "dak-release-ready-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const at = rel => (drift === rel ? "1.2.2" : VERSION);

  write(root, "package.json", `${JSON.stringify({ name: "kit", private: true, version: VERSION }, null, 2)}\n`);
  write(root, "apps/dak-studio/package.json", `${JSON.stringify({ name: "studio", private: true, version: at("apps/dak-studio/package.json") }, null, 2)}\n`);
  write(root, "packages/internal/package.json", `${JSON.stringify({ name: "internal", private: true, version: at("packages/internal/package.json") }, null, 2)}\n`);
  write(root, "python/src/cs2dak/__init__.py", `__version__ = "${at("python/src/cs2dak/__init__.py")}"\n`);
  write(root, "python/pyproject.toml", `[project]\nname = "cs2dak"\nversion = "${at("python/pyproject.toml")}"\n\n[tool.uv]\nmanaged = true\n`);
  write(root, "python/uv.lock", `[[package]]\nname = "cs2dak"\nversion = "${at("python/uv.lock")}"\n\n[[package]]\nname = "other"\nversion = "0.1.0"\n`);
  write(root, "CHANGELOG.md", withChangelog
    ? `# Changelog\n\n## [${VERSION}] — 2026-12-12\n\n### 变更\n\n- 版本源收敛到单一常量。\n\n## [1.2.2] — 2026-12-01\n\n- 旧版本。\n`
    : `# Changelog\n\n## [1.2.2] — 2026-12-01\n\n- 旧版本。\n`);
  return root;
}

test("pinned cs2df version is canonical SemVer with a derived release tag", () => {
  assert.match(CS2DF_EXACT_VERSION, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  assert.equal(CS2DF_RELEASE_TAG, `v${CS2DF_EXACT_VERSION}`);
});

test("renovate custom manager extracts the pinned cs2df version", () => {
  const renovate = JSON.parse(readFileSync(join(repoRoot, "renovate.json"), "utf8"));
  const manager = renovate.customManagers.find(entry => entry.fileMatch.includes("^scripts/fetch-cs2df-bin\\.mjs$"));
  assert.ok(manager, "renovate.json must pin scripts/fetch-cs2df-bin.mjs");
  assert.equal(manager.customType, "regex");
  assert.equal(manager.datasourceTemplate, "github-releases");
  assert.equal(manager.depNameTemplate, "Starfie1d1272/cs2-demo-format");
  assert.equal(manager.extractVersionTemplate, "^v(?<version>.*)$");

  const source = readFileSync(join(repoRoot, "scripts", "fetch-cs2df-bin.mjs"), "utf8");
  for (const pattern of manager.matchStrings) {
    const match = source.match(new RegExp(pattern));
    assert.ok(match, `renovate matchString must match the script source: ${pattern}`);
    assert.equal(match.groups.currentValue, CS2DF_EXACT_VERSION);
  }

  const rule = renovate.packageRules.find(entry =>
    entry.matchDatasources?.includes("github-releases") &&
    entry.matchPackageNames?.includes("Starfie1d1272/cs2-demo-format"));
  assert.ok(rule, "renovate.json must schedule immediate discovery for cs2df releases");
  assert.deepEqual(rule.schedule, ["at any time"]);
  assert.equal(rule.minimumReleaseAge, "0 days");
  assert.equal(rule.automerge, false);
});

test("fully synced tree with changelog notes is release ready", t => {
  const result = checkDesktopReleaseReady(makeFixture(t), VERSION);
  assert.deepEqual(result, {
    ok: true,
    version: VERSION,
    unsynced: [],
    changelog: { found: true, hasNotes: true },
    problems: [],
  });
});

for (const rel of [
  "apps/dak-studio/package.json",
  "packages/internal/package.json",
  "python/src/cs2dak/__init__.py",
  "python/pyproject.toml",
  "python/uv.lock",
]) {
  test(`drifted ${rel} blocks the release`, t => {
    const result = checkDesktopReleaseReady(makeFixture(t, { drift: rel }), VERSION);
    assert.equal(result.ok, false);
    assert.deepEqual(result.unsynced, [rel]);
    assert.match(result.problems.join("\n"), new RegExp(rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });
}

test("missing changelog section blocks the release", t => {
  const result = checkDesktopReleaseReady(makeFixture(t, { withChangelog: false }), VERSION);
  assert.equal(result.ok, false);
  assert.deepEqual(result.unsynced, []);
  assert.deepEqual(result.changelog, { found: false, hasNotes: false });
  assert.match(result.problems.join("\n"), /CHANGELOG\.md 缺少 ## \[1\.2\.3\] 版本段/);
});

test("expected version mismatch blocks the release", t => {
  const result = checkDesktopReleaseReady(makeFixture(t), "9.9.9");
  assert.equal(result.ok, false);
  assert.match(result.problems.join("\n"), /与期望 9\.9\.9 不一致/);
});
