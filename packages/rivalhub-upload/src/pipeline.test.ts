import { readFile } from "node:fs/promises";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadDemoPackageFromZip } from "@cs2dak/demo-io";
import { rivalHubEventsResponseSchema, type RivalHubEventsResponse } from "./contract";
import { buildRivalHubDemoEvidenceV1 } from "./evidence";
import { uploadDemo, type UploadDependencies, type UploadUpdate } from "./pipeline";
import { createRivalHubClient, requestJson, RivalHubHttpError, rivalHubEvidenceIdempotencyKey } from "./client";

afterEach(() => vi.unstubAllGlobals());

let zip: Uint8Array;
let fixture: RivalHubEventsResponse;
let hash: string;
const importId = "10000000-0000-4000-8000-000000000099";
let archiveMetadata: { demoSha256: string; schemaVersion: string; exporterVersion: string };
beforeAll(async () => {
  zip = await readFile("fixtures/input/sample-2026-05-17_de_ancient_Team_Spirit_13-10_Team_Falcons.zip");
  const pkg = await loadDemoPackageFromZip(zip, { profile: "evidence" });
  hash = pkg.manifest.demo!.hash!;
  archiveMetadata = {
    demoSha256: hash,
    schemaVersion: pkg.manifest.schemaVersion,
    exporterVersion: `${pkg.manifest.exporter.name}/${pkg.manifest.exporter.version}`,
  };
  fixture = rivalHubEventsResponseSchema.parse(JSON.parse(await readFile("fixtures/contracts/rivalhub-dak-events-1.json", "utf8")));
  const event = fixture.events[0]!;
  const map = event.series[0]!.maps[0]!;
  map.demoStatus = "finished_pending_demo"; map.demoSha256 = null;
  map.mapName = pkg.match.mapName; map.target.expectedMapName = pkg.match.mapName;
  map.scoreA = pkg.match.teamA.score; map.scoreB = pkg.match.teamB.score;
  const players = event.teams.flatMap(team => team.players);
  pkg.players.forEach((player, i) => {
    players[i]!.steamId64 = player.steamId64;
    players[i]!.entryId = player.teamKey === "teamA" ? map.target.entryAId : map.target.entryBId;
  });
  map.lineup = structuredClone(players);
});

it("HTTP failures retain correlation without leaking private response or credentials", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    error: { code: "UPLOAD_FAILED", message: "Rejected token=private" }, raw: "private response",
  }, { status: 422, headers: { "x-request-id": "upload-request" } })));
  const failure = await requestJson("https://example.test").catch(error => error);
  expect(failure).toMatchObject({ status: 422, code: "UPLOAD_FAILED", requestId: "upload-request", message: "Rejected token=[redacted]" });
  expect(JSON.stringify(failure)).not.toContain("private");
});

it.each(["matchMapId", "demoSha256"])("refuses a POST response with the wrong %s", async field => {
  const s = setup();
  const submit = s.deps.submit;
  s.deps.submit = async (body, key) => ({ ...await submit(body, key), [field]: "wrong-identity" });
  await expect(uploadDemo(s.deps)).rejects.toThrow("RESPONSE_MISMATCH");
  expect(s.updates.at(-1)?.phase).not.toBe("done");
  expect(s.deps.cleanup).toHaveBeenCalledOnce();
});
function setup() {
  const data = structuredClone(fixture);
  const updates: UploadUpdate[] = [];
  const requests: Array<{ path: string; body: unknown; key?: string }> = [];
  let attention = false;
  const client = createRivalHubClient(async <T,>(path: string, _method: string, body?: unknown, key?: string): Promise<T> => {
    if (path === "/events?seriesDisposition=1&archiveStatus=1") return structuredClone(data) as T;
    requests.push({ path, body, key });
    const target = (body as { target: { matchMapId: string } }).target;
    const map = data.events[0]!.series[0]!.maps.find(m => m.id === target.matchMapId)!;
    map.demoStatus = attention ? "needs_attention" : "synced"; map.demoSha256 = hash;
    map.importId = importId;
    map.demoIssues = attention ? [{ code: "ROSTER_MISMATCH", message: "请核对选手名单" }] : [];
    return { status: map.demoStatus, importId, matchMapId: map.id, demoSha256: hash, issues: map.demoIssues } as T;
  });
  const deps: UploadDependencies = {
    hash: vi.fn(async () => hash), exportZip: vi.fn(async () => zip), cleanup: vi.fn(async () => {}),
    events: client.events, submit: client.submit, choose: vi.fn(async c => c[0]!), update: u => updates.push(u),
  };
  return { data, deps, updates, requests, attention: () => { attention = true; } };
}
describe("standalone upload pipeline with real Demo + events contract", () => {
  it("stores the original ZIP after confirming Evidence", async () => {
    const s = setup();
    const events = vi.fn(s.deps.events);
    const uploadArchive = vi.fn(async () => {
      expect(s.requests.map(({ path }) => path)).toEqual(["/evidence"]);
      expect(events).toHaveBeenCalledTimes(2);
      expect(s.updates.at(-1)?.phase).toBe("done");
      expect(s.deps.cleanup).not.toHaveBeenCalled();
      return { status: "stored" } as const;
    });
    await uploadDemo({ ...s.deps, events, uploadArchive });
    expect(uploadArchive).toHaveBeenCalledExactlyOnceWith({ importId, ...archiveMetadata });
    expect(events).toHaveBeenCalledTimes(2);
    expect(s.updates.at(-1)?.phase).toBe("done");
    expect(s.deps.cleanup).toHaveBeenCalledOnce();
  });

  it.each([false, true, undefined])("handles a synced SHA with hasArchive=%s", async hasArchive => {
    const s = setup();
    const map = s.data.events[0]!.series[0]!.maps[0]!;
    Object.assign(map, {
      demoStatus: "synced", demoSha256: hash, hasArchive, importId,
    });
    const uploadArchive = vi.fn(async () => ({ status: "already_stored" }) as const);
    await uploadDemo({ ...s.deps, uploadArchive });
    if (hasArchive === false) {
      expect(s.deps.exportZip).toHaveBeenCalledOnce();
      expect(uploadArchive).toHaveBeenCalledExactlyOnceWith({ importId: map.importId, ...archiveMetadata });
      expect(s.updates.at(-1)).toMatchObject({
        phase: "done", message: "已补充保存完整比赛数据包", archiveFailed: false,
      });
    } else {
      expect(s.deps.exportZip).not.toHaveBeenCalled();
      expect(uploadArchive).not.toHaveBeenCalled();
      expect(s.updates.at(-1)).toMatchObject({ phase: "done", message: "这份 Demo 已上传，无需重复解析" });
    }
    expect(s.requests).toHaveLength(0);
    expect(s.deps.cleanup).toHaveBeenCalledOnce();
  });

  it("retains done on archive failure and retries only the missing archive", async () => {
    const s = setup();
    s.data.events[0]!.series[0]!.maps[0]!.hasArchive = false;
    const failure = new RivalHubHttpError(503, "Archive upload failed");
    const uploadArchive = vi.fn(async () => ({ status: "stored" }) as const)
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(failure);
    const warning = vi.fn();
    const deps = { ...s.deps, uploadArchive, warning, receipt: undefined };
    await uploadDemo(deps);
    expect(s.updates.at(-1)).toMatchObject({
      phase: "done", archiveFailed: true, message: expect.stringContaining("比赛已同步"),
    });
    expect(s.updates.at(-1)?.receipt?.response.importId).toBe(importId);
    expect(warning).toHaveBeenCalledWith(expect.objectContaining({ stage: "archive.upload", status: 503 }));
    await uploadDemo(deps);
    expect(s.updates.at(-1)).toMatchObject({ phase: "done", archiveFailed: true });
    await uploadDemo(deps);
    expect(s.updates.at(-1)).toMatchObject({ phase: "done", archiveFailed: false, message: "已补充保存完整比赛数据包" });
    expect(uploadArchive).toHaveBeenLastCalledWith({ importId, ...archiveMetadata });
    expect(uploadArchive).toHaveBeenCalledTimes(3);
    expect(s.requests.map(({ path }) => path)).toEqual(["/evidence"]);
    expect(s.deps.cleanup).toHaveBeenCalledTimes(3);
  });

  it("retains needs_attention and projected issues on archive failure and retry", async () => {
    const s = setup();
    s.attention();
    const map = s.data.events[0]!.series[0]!.maps[0]!;
    map.hasArchive = false;
    const issues = [{ code: "SCORE_MISMATCH", message: "请核对比分" }];
    const submit = s.deps.submit;
    s.deps.submit = async (body, key) => {
      const response = await submit(body, key);
      map.demoIssues = issues;
      return response;
    };
    const uploadArchive = vi.fn(async () => ({ status: "stored" }) as const)
      .mockRejectedValueOnce(new RivalHubHttpError(503, "Archive upload failed"));
    const deps = { ...s.deps, uploadArchive, warning: vi.fn() };
    await uploadDemo(deps);
    expect(s.updates.at(-1)).toMatchObject({
      phase: "needs_attention", archiveFailed: true, response: { issues },
      message: expect.stringContaining("比赛数据已送达"),
    });
    expect(s.updates.at(-1)?.message).toContain("SCORE_MISMATCH：请核对比分");
    await uploadDemo(deps);
    expect(s.updates.at(-1)).toMatchObject({
      phase: "needs_attention", archiveFailed: false,
      message: expect.stringContaining("SCORE_MISMATCH：请核对比分"),
    });
    expect(s.requests.map(({ path }) => path)).toEqual(["/evidence"]);
  });

  it.each([
    { hasArchive: undefined, archiveFailed: undefined },
    { hasArchive: false, archiveFailed: true },
  ])("handles archive HTTP 404 when hasArchive=$hasArchive", async ({ hasArchive, archiveFailed }) => {
    const s = setup();
    s.data.events[0]!.series[0]!.maps[0]!.hasArchive = hasArchive;
    const uploadArchive = vi.fn().mockRejectedValue(new RivalHubHttpError(
      404, "Archive upload failed", undefined, "archive-request",
    ));
    const warning = vi.fn();
    await uploadDemo({ ...s.deps, uploadArchive, warning });
    expect(warning).toHaveBeenCalledWith(expect.objectContaining({
      stage: "archive.upload", status: 404, requestId: "archive-request",
    }));
    expect(s.updates.at(-1)?.phase).toBe("done");
    expect(s.updates.at(-1)?.archiveFailed).toBe(archiveFailed);
    expect(s.updates.at(-1)?.message).toBe(archiveFailed
      ? "比赛已同步，完整数据包保存失败，可重试补传。"
      : "上传完成，网站已确认同步");
    expect(uploadArchive).toHaveBeenCalledOnce();
    expect(s.deps.cleanup).toHaveBeenCalledOnce();
  });

  it.each(["network", "http", "projection"])("retains a POST receipt after %s confirmation failure; retry only queries status", async failure => {
    const s = setup();
    s.deps.uploadArchive = vi.fn(async () => ({ status: "stored" }) as const);
    const events = s.deps.events;
    let reads = 0;
    s.deps.events = async () => {
      if (++reads === 2) {
        if (failure === "projection") return structuredClone(fixture);
        throw Object.assign(new Error("connection failed https://user:private@example.test?token=private"), { status: failure === "http" ? 503 : 0, requestId: "confirm-123" });
      }
      return events();
    };
    await expect(uploadDemo(s.deps)).rejects.toMatchObject({ code: "STATUS_UNCONFIRMED", stage: "confirmation" });
    const receipt = s.updates.at(-1)!.receipt!;
    expect(receipt.response).toMatchObject({ matchMapId: receipt.target.map.id, demoSha256: hash });
    expect(s.requests).toHaveLength(1);
    // Even a repeated status outage cannot trigger another export or POST.
    s.deps.receipt = receipt;
    s.deps.events = async () => { throw new Error("offline"); };
    await expect(uploadDemo(s.deps)).rejects.toThrow("STATUS_UNCONFIRMED");
    s.deps.events = events;
    await uploadDemo(s.deps);
    expect(s.updates.at(-1)?.phase).toBe("done");
    expect(s.requests).toHaveLength(1);
    expect(s.deps.exportZip).toHaveBeenCalledOnce();
    expect(s.deps.uploadArchive).not.toHaveBeenCalled();
  });
  it("rejects a changed file on receipt retry without another POST", async () => {
    const s = setup(); await uploadDemo(s.deps);
    s.deps.receipt = s.updates.at(-1)!.receipt;
    s.deps.hash = async () => "0".repeat(64);
    await expect(uploadDemo(s.deps)).rejects.toThrow("DEMO_CHANGED");
    expect(s.requests).toHaveLength(1);
  });
  it("matches and submits Evidence V1 through the HTTP client; second upload skips export", async () => {
    const s = setup(); await uploadDemo(s.deps);
    expect(s.requests[0]!.path).toBe("/evidence");
    expect(s.requests[0]!.body).toMatchObject({ contract: { contractVersion: "rivalhub-demo-evidence/1" }, source: { demoSha256: hash } });
    expect(s.requests[0]!.key).toBe(await rivalHubEvidenceIdempotencyKey(s.data.events[0]!.series[0]!.maps[0]!.id, s.requests[0]!.body));
    expect(s.updates.at(-1)?.phase).toBe("done");
    await uploadDemo(s.deps);
    expect(s.deps.exportZip).toHaveBeenCalledTimes(1); expect(s.requests).toHaveLength(1);
    expect(s.deps.cleanup).toHaveBeenCalledTimes(2);
  });
  it("pauses for a user-selected ambiguous target", async () => {
    const s = setup(); const maps = s.data.events[0]!.series[0]!.maps;
    const second = structuredClone(maps[0]!); second.id = "10000000-0000-4000-8000-000000000099"; second.target.matchMapId = second.id;
    maps.push(second); s.deps.choose = vi.fn(async c => c[1]!);
    await uploadDemo(s.deps);
    expect(s.deps.choose).toHaveBeenCalledOnce();
    expect(s.requests[0]!.body).toMatchObject({ target: { matchMapId: second.id } });
  });
  it("falls back from partial EventRoster and surfaces server needs_attention", async () => {
    const s = setup(); s.data.events[0]!.teams = []; s.attention(); await uploadDemo(s.deps);
    expect(s.updates.at(-1)).toMatchObject({ phase: "needs_attention", message: "ROSTER_MISMATCH：请核对选手名单" });
  });
  it("cleans up after a failed POST; retry uses identical idempotency key", async () => {
    const s = setup(); const submit = s.deps.submit; let firstKey = "";
    s.deps.submit = async (_body, key) => { firstKey = key; throw new Error("NETWORK"); };
    await expect(uploadDemo(s.deps)).rejects.toThrow("NETWORK");
    expect(s.deps.cleanup).toHaveBeenCalledOnce();
    s.deps.submit = submit; await uploadDemo(s.deps); expect(s.requests[0]!.key).toBe(firstKey);
  });
  it("preserves the first failure when cleanup also fails", async () => {
    const s = setup(); const primary = new Error("NETWORK: original failure");
    s.deps.hash = async () => { throw primary; };
    s.deps.cleanup = async () => { throw new Error("Permission denied /tmp/private"); };
    s.deps.warning = vi.fn();
    await expect(uploadDemo(s.deps)).rejects.toBe(primary);
    expect(s.deps.warning).toHaveBeenCalledWith(expect.objectContaining({ stage: "cleanup", message: "Permission denied [path]" }));
  });
  it("keeps a successful upload successful when cleanup or warning reporting fails", async () => {
    const s = setup();
    s.deps.cleanup = async () => { throw new Error("Cleanup failure"); };
    s.deps.warning = vi.fn(() => { throw new Error("Logger failure"); });
    await expect(uploadDemo(s.deps)).resolves.toBeUndefined();
    expect(s.updates.at(-1)?.phase).toBe("done");
    expect(vi.mocked(s.deps.warning!).mock.calls.filter(([diagnostic]) => diagnostic.stage === "cleanup")).toHaveLength(1);
  });
  it("rejects changed raw files before upload", async () => {
    const s = setup(); s.deps.hash = async () => "0".repeat(64);
    await expect(uploadDemo(s.deps)).rejects.toThrow("DEMO_CHANGED");
    expect(s.requests).toHaveLength(0); expect(s.deps.cleanup).toHaveBeenCalledOnce();
  });
  it("retains both roster fallback reasons and optional skips without changing upload success", async () => {
    const s = setup();
    s.data.events[0]!.teams = [];
    s.data.events[0]!.series[0]!.maps[0]!.lineup = [];
    s.deps.warning = vi.fn();
    await uploadDemo(s.deps);
    const diagnostics = vi.mocked(s.deps.warning).mock.calls.map(([diagnostic]) => diagnostic);
    expect(diagnostics.filter(diagnostic => diagnostic.code === "OPTIONAL_INPUT_SKIPPED")).toHaveLength(4);
    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "participants.event_roster.fallback" }),
      expect.objectContaining({ stage: "participants.lineup.fallback" }),
    ]));
    expect(s.requests).toHaveLength(1);
    expect(s.updates.at(-1)?.phase).toBe("done");
  });

  it("filters cs2-demo-format/3.1 plant_abort and defuse_abort out of V1 objectives", async () => {
    const basePkg = await loadDemoPackageFromZip(zip, { profile: "evidence" });
    const roundNumber = basePkg.rounds[0]!.roundNumber;
    const validBomb = {
      roundNumber,
      tick: basePkg.rounds[0]!.freezeEndTick + 50,
      type: "planted" as const,
      site: "a" as const,
      actorIndex: 0,
      position: { x: 0, y: 0, z: 0 },
    };
    const pkg31 = {
      ...basePkg,
      manifest: {
        ...basePkg.manifest,
        schemaVersion: "cs2-demo-format/3.1" as const,
      },
      bombs: [
        ...basePkg.bombs,
        { ...validBomb, tick: validBomb.tick - 20, type: "plant_abort" as const },
        { ...validBomb, tick: validBomb.tick + 20, type: "defuse_abort" as const },
        validBomb,
      ],
    };
    const event = fixture.events[0]!;
    const map = event.series[0]!.maps[0]!;
    const identities = new Map(
      basePkg.players.map((p, idx) => [
        p.steamId64,
        {
          steamId64: p.steamId64,
          nameSnapshot: p.name,
          userId: `user-${idx}`,
          eventRosterMemberId: `member-${idx}`,
          entryId: p.teamKey === "teamA" ? map.target.entryAId : map.target.entryBId,
        },
      ]),
    );
    const evidence = buildRivalHubDemoEvidenceV1(
      pkg31,
      { ...map.target, stageRunId: map.target.stageRunId ?? undefined },
      identities,
    ) as {
      source: { sourceSchemaVersion: string };
      sourceFacts: { objectives: Array<{ type: string }> };
    };
    const types = evidence.sourceFacts.objectives.map((o) => o.type);
    expect(types).not.toContain("plant_abort");
    expect(types).not.toContain("defuse_abort");
    expect(evidence.sourceFacts.objectives).toHaveLength(basePkg.bombs.length + 1);
    expect(evidence.source.sourceSchemaVersion).toBe("cs2-demo-format/3.1");
  });

});
