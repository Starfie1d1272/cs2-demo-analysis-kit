import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { afterEach, expect, it } from 'vitest';
import {
  getDemoPackage,
  invalidateLibrarySourceCaches,
  removeDemoStorageOnly,
} from './library';
import { getStorage } from './storage';

const blobs = getStorage().blobs('demos');
const fixture = (name: string) => new URL(`../../../../fixtures/input/${name}.zip`, import.meta.url);
const nuke = 'cologne-major-2026-stage3-smoke-de_nuke';
const ancient = 'sample-2026-05-17_de_ancient_Team_Spirit_13-10_Team_Falcons';

async function store(id: string, name = id) {
  await blobs.put(id, Uint8Array.from(await readFile(fixture(name))).buffer);
}

afterEach(async () => {
  invalidateLibrarySourceCaches();
  for (const id of await blobs.keys()) await blobs.delete(id);
});

it('keeps only the three most recently used parsed ZIPs across match navigation', async () => {
  const ids = [
    nuke,
    ancient,
    'sample-2026-02-09_de_nuke_FURIA_2-13_Team_Vitality',
    'sample-2026-05-17_de_mirage_Team_Spirit_13-7_Team_Falcons',
    'sample-2026-02-09_de_inferno_Team_Vitality_13-8_FURIA',
    'sample-2026-02-09_de_overpass_Team_Vitality_13-10_FURIA',
    'sample-2026-05-17_de_dust2_Team_Spirit_16-12_Team_Falcons',
    'sample-2026-02-09_de_mirage_FURIA_13-11_Team_Vitality',
  ];
  for (const id of ids) await store(id);
  const opened = new Map(ids.slice(0, 4).map((id) => [id, getDemoPackage(id)]));
  // More pending requests than the completed capacity must still coalesce.
  expect(getDemoPackage(nuke)).toBe(opened.get(nuke));
  await Promise.all(opened.values());
  for (const id of ids.slice(4)) {
    const pending = getDemoPackage(id);
    expect(getDemoPackage(id)).toBe(pending);
    await pending;
    opened.set(id, pending);
  }
  const [overpass, dust, mirage] = ids.slice(-3);
  expect(getDemoPackage(overpass)).toBe(opened.get(overpass)); // Touch the oldest cached entry.
  const reopened = getDemoPackage(nuke);
  expect(reopened).not.toBe(opened.get(nuke));
  expect((await reopened).match.mapName).toBe('de_nuke');
  expect(getDemoPackage(overpass)).toBe(opened.get(overpass));
  expect(getDemoPackage(mirage)).toBe(opened.get(mirage));
  const evicted = getDemoPackage(dust);
  expect(evicted).not.toBe(opened.get(dust));
  await evicted;
});

it('coalesces pending loads, retries after failure and never restores an invalidated package', async () => {
  const id = 'source';
  const missing = getDemoPackage(id);
  expect(getDemoPackage(id)).toBe(missing);
  await expect(missing).rejects.toThrow('demo 不存在或已被删除');

  await store(id, nuke);
  const before = getDemoPackage(id);
  invalidateLibrarySourceCaches();
  expect((await before).match.mapName).toBe('de_nuke');
  await store(id, ancient);
  const updated = getDemoPackage(id);
  expect(getDemoPackage(id)).toBe(updated);
  expect((await updated).match.mapName).toBe('de_ancient');

  await removeDemoStorageOnly(id);
  await expect(getDemoPackage(id)).rejects.toThrow('demo 不存在或已被删除');
});
