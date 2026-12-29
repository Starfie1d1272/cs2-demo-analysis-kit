import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkDesktopReleaseReady, compareSemver, evaluateAutoReleaseDecision } from "./check-desktop-release-ready.mjs";
import { CS2DF_EXACT_VERSION, CS2DF_RELEASE_TAG, CS2DF_SUPPORTED_MAJORS } from "./fetch-cs2df-bin.mjs";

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
  assert.ok(CS2DF_SUPPORTED_MAJORS.includes(Number(CS2DF_EXACT_VERSION.split(".")[0])));
});

test("compareSemver orders canonical versions and tolerates a v prefix", () => {
  assert.equal(compareSemver("1.2.3", "1.2.4"), -1);
  assert.equal(compareSemver("1.3.0", "1.2.9"), 1);
  assert.equal(compareSemver("2.0.0", "10.0.0"), -1);
  assert.equal(compareSemver("1.2.3", "1.2.3"), 0);
  assert.equal(compareSemver("v1.2.3", "1.2.3"), 0);
  assert.equal(compareSemver("v1.2.4", "v1.2.3"), 1);
  assert.throws(() => compareSemver("1.2", "1.2.3"), /x\.y\.z/);
  assert.throws(() => compareSemver("1.2.3-rc.1", "1.2.3"), /x\.y\.z/);
});

test("auto release decision requires a bumped version before touching tags", () => {
  const base = { nextVersion: "1.2.3", existingTagSha: "", headSha: "abc" };
  assert.deepEqual(evaluateAutoReleaseDecision({ ...base, prevVersion: "1.2.3" }), {
    shouldRelease: false,
    reason: "version-not-bumped",
  });
  assert.deepEqual(evaluateAutoReleaseDecision({ ...base, prevVersion: "1.3.0" }), {
    shouldRelease: false,
    reason: "version-not-bumped",
  });
  assert.deepEqual(evaluateAutoReleaseDecision({ ...base, prevVersion: "1.2.2" }), {
    shouldRelease: true,
    action: "create-tag",
  });
  assert.deepEqual(evaluateAutoReleaseDecision({ ...base, prevVersion: "" }), {
    shouldRelease: true,
    action: "create-tag",
  });
});

test("auto release decision reuses a tag on the same commit and rejects a moved tag", () => {
  const base = { prevVersion: "1.2.2", nextVersion: "1.2.3" };
  assert.deepEqual(evaluateAutoReleaseDecision({ ...base, existingTagSha: "abc", headSha: "abc" }), {
    shouldRelease: true,
    action: "reuse-tag",
  });
  assert.deepEqual(evaluateAutoReleaseDecision({ ...base, existingTagSha: "def", headSha: "abc" }), {
    shouldRelease: false,
    error: true,
    reason: "tag-points-to-different-commit",
  });
});

test("renovate custom manager extracts the pinned cs2df version", () => {
  const renovate = JSON.parse(readFileSync(join(repoRoot, "renovate.json"), "utf8"));
  const manifest = "python/src/cs2dak/cs2df-native.json";
  const manager = renovate.customManagers.find(entry =>
    entry.managerFilePatterns?.some(pattern => new RegExp(pattern.slice(1, -1)).test(manifest)));
  assert.ok(manager, "renovate.json must pin the native cs2df manifest via managerFilePatterns");
  assert.equal(manager.fileMatch, undefined);
  assert.equal(manager.customType, "regex");
  assert.equal(manager.datasourceTemplate, "github-releases");
  assert.equal(manager.depNameTemplate, "Starfie1d1272/cs2-demo-format");
  assert.equal(manager.extractVersionTemplate, "^v(?<version>.*)$");

  const filePattern = manager.managerFilePatterns[0].replace(/^\/|\/$/g, "");
  assert.ok(!new RegExp(filePattern).test("scripts/other.mjs"));

  const source = readFileSync(join(repoRoot, manifest), "utf8");
  for (const pattern of manager.matchStrings) {
    const match = source.match(new RegExp(pattern));
    assert.ok(match, `renovate matchString must match the native manifest: ${pattern}`);
    assert.equal(match.groups.currentValue, CS2DF_EXACT_VERSION);
  }

  const rule = renovate.packageRules.find(entry =>
    entry.matchDatasources?.includes("github-releases") &&
    entry.matchPackageNames?.includes("Starfie1d1272/cs2-demo-format"));
  assert.ok(rule, "renovate.json must schedule immediate discovery for cs2df releases");
  assert.deepEqual(rule.schedule, ["at any time"]);
  assert.equal(rule.minimumReleaseAge, "0 days");
  assert.equal(rule.automerge, false);
  assert.equal(rule.groupName, "CS2 native parser");
  assert.equal(rule.groupSlug, "cs2df");
});

test("stable promotion lock is held only by release.yml and latest is promoted last", () => {
  const read = rel => readFileSync(join(repoRoot, ".github", "workflows", rel), "utf8");
  const groupOf = text => text.match(/^\s*group:\s*(\S+)\s*$/m)?.[1];
  const auto = read("auto-release-desktop.yml");
  const release = read("release.yml");

  assert.equal(groupOf(auto), "desktop-auto-release-detect");
  assert.equal(groupOf(release), "desktop-stable-release");
  assert.notEqual(groupOf(auto), groupOf(release));
  for (const [name, text] of [["auto-release-desktop.yml", auto], ["release.yml", release]]) {
    assert.match(text, /cancel-in-progress: false\n\s*queue: max/, `${name} must queue pending runs`);
  }

  const makeLatest = release.indexOf("make_latest: false");
  const promoteJob = release.indexOf("\n  promote:");
  const publishManifests = release.indexOf('publish_manifest "$RUNNER_TEMP/r2/latest-v2.json" latest-v2.json');
  const promoteLatest = release.indexOf('gh release edit "$RELEASE_TAG" --latest');
  assert.ok(makeLatest > -1, "release.yml must not mark the new release latest on creation");
  assert.ok(promoteJob > makeLatest, "promote job runs after the release job creates the GitHub Release");
  assert.match(release.slice(promoteJob), /needs: \[source, release\]/);
  assert.ok(publishManifests > promoteJob, "stable manifests are published by the promote job");
  assert.ok(promoteLatest > publishManifests, "GitHub latest is promoted after stable manifests are published");
  assert.ok(!release.includes("uploader-manifest.json"), "Studio release.yml must not overwrite Uploader manifests");
});

test("promote reads every R2 stable entry point directly before promoting", () => {
  const release = readFileSync(join(repoRoot, ".github", "workflows", "release.yml"), "utf8");
  const monotonic = release.slice(
    release.indexOf("Verify monotonic promotion"),
    release.indexOf("Verify public assets and manifests"),
  );
  assert.ok(monotonic.startsWith("Verify monotonic promotion"), "promote must keep a monotonicity step");
  assert.match(monotonic, /aws s3 cp "s3:\/\/\$\{R2_BUCKET\}\/releases\/\$1" - --endpoint-url "\$R2_ENDPOINT"/);
  for (const entry of [
    "read_stable_version install-manifest.json appVersion",
    "read_stable_version latest-v2.json version",
  ]) {
    assert.ok(monotonic.includes(entry), `promote must read R2 stable ${entry}`);
  }
  assert.match(monotonic, /"\$latest" "\$install_version" "\$runtime_version"/);
});

test("uploader release workflow is decoupled and verifies signed live CDN pair", () => {
  const workflow = readFileSync(join(repoRoot, ".github", "workflows", "release-uploader.yml"), "utf8");
  const windowsCi = readFileSync(join(repoRoot, ".github", "workflows", "uploader-windows.yml"), "utf8");
  assert.match(workflow, /tags: \['uploader-v\*'\]/);
  assert.match(workflow, /environment: desktop-release/);
  assert.match(workflow, /make_latest: false/);
  assert.match(workflow, /--verify-public-key "\$client_pubkey"/);
  assert.match(workflow, /minimum_supported_version.*must not exceed release version/);
  assert.ok(
    workflow.indexOf("Preflight Uploader release and monotonic version") <
      workflow.indexOf("Upload and verify versioned R2 assets"),
    "monotonicity check must run before uploading public R2 assets",
  );
  assert.match(workflow, /verify_detached_signature\(manifest_bytes, sig_bytes, UPLOADER_MANIFEST_PUBLIC_KEY\)/);
  assert.match(workflow, /\$R2_PUBLIC_BASE\/releases\/uploader\/latest\.json"/);
  assert.match(workflow, /\$R2_PUBLIC_BASE\/releases\/uploader\/latest\.json\.sig"/);
  assert.ok(!workflow.includes("latest.json?t="), "CDN readback must verify the un-query-stringed URL");
  assert.match(windowsCi, /apps\/rivalhub-uploader\/package\.json/);
});

test("frozen cs2df checks target the PyInstaller 6 layout", () => {
  const build = readFileSync(join(repoRoot, ".github", "workflows", "_desktop-build.yml"), "utf8");
  const uploaderRelease = readFileSync(join(repoRoot, ".github", "workflows", "release-uploader.yml"), "utf8");
  for (const frozen of [
    "DAK Studio.app/Contents/Frameworks/bin/cs2df",
    "dak-studio/_internal/bin/cs2df.exe",
  ]) {
    assert.ok(build.includes(frozen), `_desktop-build.yml must verify ${frozen}`);
  }
  for (const frozen of [
    "RivalHub Demo Uploader.app/Contents/Frameworks/bin/cs2df",
    "rivalhub-demo-uploader/_internal/bin/cs2df.exe",
  ]) {
    assert.ok(uploaderRelease.includes(frozen), `release-uploader.yml must verify ${frozen}`);
  }
  assert.ok(!build.includes("Contents/MacOS/bin/cs2df"), "macOS frozen path must not use the pre-PyInstaller 6 layout");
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
