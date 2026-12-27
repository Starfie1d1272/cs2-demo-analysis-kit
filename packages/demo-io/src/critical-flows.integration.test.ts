import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { beforeAll, expect, it } from "vitest";
import { buildPlayerRoundPerformanceFacts, createReplaySource, normalizeDemoPackage, parsePackageJson } from "@cs2dak/core";
import { deriveRRSignals } from "@cs2dak/analytics";
import { analyzeDemoPackage, buildRatingSpatialContext,buildSeasonCohort } from "@cs2dak/pipeline";
import { demoPackageSchema } from "@cs2dak/contract";
import { loadDemoPackageFromZip, loadReplaySourceFromZip } from "./index.js";
import { extractMatchMapIntelligenceFacts } from "@cs2dak/tactics";

let bytes: Uint8Array;
beforeAll(async () => {
  bytes = await readFile("fixtures/input/cologne-major-2026-stage3-smoke-de_nuke.zip");
});
const archive = () => JSZip.loadAsync(bytes);
const encoded = (zip: JSZip) => zip.generateAsync({ type: "uint8array" });

it("imports a real cs2df ZIP with exact identity, event counts and canonical analysis", async () => {
  const pkg = await loadDemoPackageFromZip(bytes);
  expect(pkg.manifest.exporter).toMatchObject({ name: "cs2df", version: "3.1.0" });
  expect(pkg.manifest.demo?.sourceFileName).toBe("aurora-vs-9z-m1-nuke.dem");
  expect(pkg.match).toMatchObject({ mapName: "de_nuke", teamA: { name: "9z", score: 1 }, teamB: { name: "Aurora Gaming", score: 13 } });
  expect(pkg.players).toHaveLength(10);
  expect(pkg.players[0]?.steamId64).toBe("76561198067722198");
  expect(pkg.rounds).toHaveLength(14);
  expect(pkg.kills).toHaveLength(94);
  expect(pkg.damages).toHaveLength(352);
  expect(pkg.bombs).toHaveLength(41);
  expect(pkg.grenades).toHaveLength(212);
  expect(pkg.replay?.rounds.length).toBeGreaterThan(0);
  expect(pkg.shots).toBeDefined();
  expect(pkg.duels).toBeDefined();
  const bundle = analyzeDemoPackage(pkg);
  expect(bundle.qa).toMatchObject({ ok: true, summary: { issueCount: 0 } });
  expect(bundle.scoreboard).toHaveLength(10);
  expect(bundle.scoreboard.find(row => row.steamId64 === "76561198067722198"))
    .toMatchObject({ kills: 10, deaths: 12 });
  expect(bundle.playerRoundFacts).toHaveLength(140);
  expect(bundle.provenance.sourceDemoHash).toBe(pkg.manifest.demo?.hash);
});

it("opens only replay inputs and preserves the true 3.0 grid, post-result tail and effective HP", async () => {
  const zip = await archive();
  const { files } = JSON.parse(await zip.file("manifest.json")!.async("string"));
  // None of these files belongs to the replay producer.
  for (const key of ["duels", "blinds", "playerStats", "clutches"]) zip.file(files[key], "{bad");
  const pkg = await loadReplaySourceFromZip(await encoded(zip));
  const source = createReplaySource(pkg)!;
  expect(pkg.manifest.schemaVersion).toBe("cs2-demo-format/3.0");
  expect(source.roundNumbers).toHaveLength(14);
  const round = source.round(1);
  const { frames, loadout } = round.players[0]!;
  expect(round).toMatchObject({
    sourceId: source.sourceId, frameCount: 609, officialEndTick: 5821, targetEndTick: 6141,
    groundWeapons: null,
  });
  expect(frames[0]).toMatchObject({
    tick: 1274, x: -1832, y: -1160, z: -416, grenades: [], hasHelmet: null, isScoped: null, ammo: null,
  });
  expect(loadout?.hasHelmet).toBe(false);
  expect(frames.at(-1)?.tick).toBe(6138);
  expect(round.shots?.[0]).toMatchObject({ tick: 1291, ammo: null, posture: null });
  expect(round.grenades[0]?.firePoints).toBeNull();
  expect(round.kills[0]?.killerBlinded).toBeNull();
  expect(round.damages.reduce((sum, hit) => hit.enemy ? sum + hit.healthDamage : sum, 0)).toBe(700);
  expect(() => source.round(15)).toThrow(RangeError);
});

it("bounds a missing C4 pickup by the next observed carrier, preserving both drop locations", async () => {
  const pkg = await loadReplaySourceFromZip(bytes);
  // Reproduce two observed consecutive-drop sequences by removing only the first
  // pickup from a real Nuke round. The next held sample is three ticks later.
  const bombs = pkg.bombs.filter(event => event.tick !== 17386);
  const round = createReplaySource({ ...pkg, bombs })!.round(3);
  expect(round.groundBombs.slice(0, 2)).toEqual([
    { x: 979, y: -2123, z: -416, startTick: 16392, endTick: 17389 },
    { x: 921, y: -1617, z: -416, startTick: 20246, endTick: 20389 },
  ]);
  expect(round.bombEvents.map(e => e.tick)).toEqual([16392, 20246, 20389, 20456, 21124]);
});

it("distinguishes missing observations from an empty stream and rejects mismatched replay identity", async () => {
  const pkg = await loadReplaySourceFromZip(bytes);
  const missing = { ...pkg, shots: undefined };
  expect(createReplaySource(missing)!.round(1).shots).toBeNull();
  const empty = { ...pkg, shots: { ...pkg.shots!, tracks: [] }, weapons: [] };
  const round = createReplaySource(empty, "one")!.round(1);
  expect(round.shots).toEqual([]);
  expect(round.groundWeapons).toEqual([]);
  expect(round.sourceId).toBe("one");
  expect(createReplaySource({ ...pkg, replay: undefined })).toBeNull();
  expect(() => createReplaySource({ ...pkg, match: { ...pkg.match, tickrate: 128 } })).toThrow(/tickrate/);
  const grid = pkg.replay!.rounds[0]!;
  const selectGrid = (first: typeof grid) =>
    createReplaySource({ ...pkg, replay: { ...pkg.replay!, rounds: [first] } })!.round(1);
  expect(() => selectGrid({ ...grid, players: [...grid.players, grid.players[0]!] })).toThrow(/playerIndex/);
  expect(() => selectGrid({ ...grid, startTick: pkg.rounds[1]!.startTick })).toThrow(/boundary/);
});

it("rejects an absent required event stream rather than manufacturing an empty one", async () => {
  const zip = await archive();
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
  zip.remove(manifest.files.kills);
  await expect(loadDemoPackageFromZip(await encoded(zip))).rejects.toThrow("Missing");
});

it("rejects malformed required JSON and incompatible package versions", async () => {
  const zip = await archive();
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
  zip.file(manifest.files.kills, "{broken json");
  await expect(loadDemoPackageFromZip(await encoded(zip))).rejects.toThrow();
  zip.file("manifest.json", JSON.stringify({ ...manifest, schemaVersion: "cs2-demo-format/2.0" }));
  await expect(loadDemoPackageFromZip(await encoded(zip))).rejects.toThrow("不支持的包版本");
});

it("downgrades optional replay failures while preserving required facts", async () => {
  const zip = await archive();
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
  zip.remove(manifest.files.replay);
  const absent = await loadDemoPackageFromZip(await encoded(zip));
  expect(absent.replay).toBeUndefined();
  zip.file(manifest.files.replay, "{broken json");
  const malformed = await loadDemoPackageFromZip(await encoded(zip), {
    onDiagnostic: () => { throw new Error("diagnostic sink unavailable"); },
  });
  expect(malformed).toEqual(absent);
  expect(malformed.kills).toHaveLength(94);
});

it("does not credit a teamkill as an enemy opening", async () => {
  const pkg = await loadDemoPackageFromZip(bytes);
  const a = pkg.players.findIndex(player => player.teamKey === "teamA");
  const b = pkg.players.findIndex((player, index) => player.teamKey === "teamA" && index !== a);
  const enemy = pkg.players.findIndex(player => player.teamKey === "teamB");
  const round = pkg.rounds[0]!;
  const source = { ...pkg, rounds: [round], damages: [], blinds: [], grenades: [], bombs: [], clutches: [], playerEconomies: [], replay: undefined, shots: undefined, duels: undefined, kills: [
    { ...pkg.kills[0]!, roundNumber: round.roundNumber, tick: round.freezeEndTick + 1, killerIndex: a, victimIndex: b },
    { ...pkg.kills[0]!, roundNumber: round.roundNumber, tick: round.freezeEndTick + 2, killerIndex: enemy, victimIndex: a },
  ] };
  const facts = buildPlayerRoundPerformanceFacts(source);
  expect(facts.playerRounds.find(row => row.openingDuel === "won")?.steamId64).toBe(pkg.players[enemy]!.steamId64);
  expect(facts.playerRounds.filter(row => row.openingDuel !== "none")).toHaveLength(2);
});

it("preserves null context buckets when an optional scoring source is absent", async () => {
  const pkg = await loadDemoPackageFromZip(bytes);
  const withoutEconomies = { ...pkg, playerEconomies: [] };
  const withoutRounds = { ...pkg, rounds: [] };
  expect(deriveRRSignals(withoutEconomies, buildPlayerRoundPerformanceFacts(withoutEconomies), buildRatingSpatialContext(withoutEconomies))[0]?.combat.killsByBuyDelta).toBeNull();
  expect(deriveRRSignals(withoutRounds, buildPlayerRoundPerformanceFacts(withoutRounds), buildRatingSpatialContext(withoutRounds))[0]?.combat.killsByManState).toBeNull();
});

it("reusing the same Ancient package and real nav facade cannot mutate prior CT rotation facts", async () => {
  const ancient = await readFile("fixtures/input/sample-2026-05-17_de_ancient_Team_Spirit_13-10_Team_Falcons.zip");
  const pkg = await loadDemoPackageFromZip(ancient);
  const first = extractMatchMapIntelligenceFacts(pkg, { matchId: "ancient" });
  expect(first.teamShapeRounds.every(row => row.availability.nav === "available")).toBe(true);
  expect(first.ctRotationRounds).toHaveLength(pkg.rounds.length * 5);
  expect(first.ctRotationRounds.some(row => row.initialResponsibilityResolved)).toBe(true);
  const snapshot = structuredClone(first.ctRotationRounds);
  const repeated = extractMatchMapIntelligenceFacts(pkg, { matchId: "ancient" });
  expect(repeated.ctRotationRounds).toEqual(snapshot);
});

it("keeps future-minor facts and strings intact while isolating invalid optional columns", async () => {
  const zip = await archive();
  const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
  manifest.schemaVersion = "cs2-demo-format/3.99";
  manifest.files.future = "unregistered.json";
  zip.file("manifest.json", JSON.stringify(manifest));
  const players = JSON.parse(await zip.file(manifest.files.players)!.async("string"));
  players[0].name = "NaN";
  zip.file(manifest.files.players, JSON.stringify(players));
  zip.file(manifest.files.replay, '{"rounds":[]}');
  const shots = JSON.parse(await zip.file(manifest.files.shots)!.async("string"));
  shots.tracks[0].playerIndex = players.length;
  zip.file(manifest.files.shots, JSON.stringify(shots));
  const buffer = await encoded(zip);
  const stages: string[] = [];
  const pkg = await loadDemoPackageFromZip(buffer, {onDiagnostic: d => stages.push(d.stage)});
  expect(pkg.replay).toBeUndefined();
  expect(stages).toContain("package.optional.replay.validate");
  expect(stages).toContain("package.optional.shots.validate");
  expect(pkg.shots).toBeUndefined();
  expect(() => normalizeDemoPackage({...pkg,shots})).toThrow();
  expect(pkg.players[0]?.name).toBe("NaN");
  expect(parsePackageJson('{"name":"NaN"}')).toEqual({name:"NaN"});
  expect(() => parsePackageJson('{"n":NaN}')).toThrow(SyntaxError);
  const evidence = await loadDemoPackageFromZip(buffer, {profile:"evidence"});
  expect(evidence.kills).toEqual(pkg.kills);
  expect(evidence.duels).toBeUndefined();
  expect(analyzeDemoPackage(evidence).sourceSchemaVersion).toBe(manifest.schemaVersion);
  const { kills, ...missing } = pkg;
  expect(kills.length).toBeGreaterThan(0);
  expect(demoPackageSchema.safeParse(missing).success).toBe(false);
  expect(normalizeDemoPackage({...pkg,kills:[]}).kills).toEqual([]);
  expect(() => normalizeDemoPackage({...pkg,duels:{windows:[]}})).toThrow();
  const other = await loadDemoPackageFromZip(bytes,{profile:"evidence"});
  const cohort=buildSeasonCohort([{matchId:"future",pkg:evidence},{matchId:"old",pkg:other}]);
  expect(cohort.provenance.sourceSchemaVersions).toEqual([other.manifest.schemaVersion, manifest.schemaVersion]);
  expect(cohort.provenance.matches.map(m=>m.sourceSchemaVersion)).toEqual([manifest.schemaVersion,other.manifest.schemaVersion]);
});
