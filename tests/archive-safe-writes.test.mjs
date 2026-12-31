import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { updateArchive, mergeNoaaRecords, mergeAndPrune, freezeCompletedYear, historyKey } from "../netlify/functions/_weather-archive.mjs";

/* A store with the same conditional writes as Netlify Blobs. */
function memStore() {
  const m = new Map();
  let n = 0;
  return {
    m,
    async getWithMetadata(k) { const e = m.get(k); return e ? { data: structuredClone(e.data), etag: e.etag, metadata: e.metadata } : null; },
    async getMetadata(k) { const e = m.get(k); return e ? { etag: e.etag, metadata: e.metadata } : null; },
    async setJSON(k, data, { onlyIfMatch, onlyIfNew, metadata = {} } = {}) {
      const e = m.get(k);
      if ((onlyIfNew && e) || (onlyIfMatch && e?.etag !== onlyIfMatch)) return { modified: false };
      m.set(k, { data: structuredClone(data), etag: `"${++n}"`, metadata });
      return { modified: true, etag: `"${n}"` };
    }
  };
}
const HOUR = 3_600_000;
const now = Date.now();
const rec = (t, extra = {}) => ({ measurementDateTime: new Date(t).toISOString(), airTempAvg: -5, ...extra });
const opts = (store) => ({ store, waitMs: 1 });
const KEY = "stations/fts-boslo.json";

test("the installed blobs library has conditional writes (8.x ignored them silently)", () => {
  const { version } = JSON.parse(readFileSync(new URL("../node_modules/@netlify/blobs/package.json", import.meta.url), "utf8"));
  assert.ok(Number(version.split(".")[0]) >= 10, version);
});

test("two writers at once: neither loses the other's records", async () => {
  const store = memStore();
  await updateArchive("fts-boslo", () => ({ observations: [rec(now - 9 * HOUR)] }), opts(store));
  let raced = false;
  await updateArchive("fts-boslo", async (a) => {
    if (!raced) { // a backfill saves between this writer's read and its save
      raced = true;
      await mergeNoaaRecords("fts-boslo", [rec(now - 5 * HOUR, { source: "noaa" })], opts(store));
    }
    return { observations: mergeAndPrune(a.observations, [rec(now - HOUR)]) };
  }, opts(store));
  assert.equal(store.m.get(KEY).data.observations.length, 3);
});

test("many writers at once all land", async () => {
  const store = memStore();
  await Promise.all(Array.from({ length: 5 }, (_, i) => mergeNoaaRecords("fts-boslo", [rec(now - (i + 1) * HOUR, { source: "noaa" })], { ...opts(store), tries: 20 })));
  assert.equal(store.m.get(KEY).data.observations.length, 5);
});

test("a save that can never go through fails loudly instead of overwriting", async () => {
  const store = { ...memStore(), setJSON: async () => ({ modified: false }) };
  await assert.rejects(updateArchive("fts-boslo", () => ({ observations: [] }), { ...opts(store), tries: 2 }), /kept changing/);
});

const year = new Date(now).getUTCFullYear() - 1;
const JAN5 = Date.UTC(year + 1, 0, 5);
const DEC = Date.UTC(year, 11, 30);

test("the year is frozen from January 3, once, and joins a file an import had started", async () => {
  const store = memStore();
  const k = historyKey("fts-boslo", year);
  assert.equal(await freezeCompletedYear("fts-boslo", [rec(DEC)], { ...opts(store), now: Date.UTC(year + 1, 0, 2) }), null);
  store.m.set(k, { data: { stationId: "fts-boslo", year, source: "historical-import", observations: [rec(DEC - 48 * HOUR)] }, etag: "x", metadata: {} });
  assert.equal(await freezeCompletedYear("fts-boslo", [rec(DEC), rec(JAN5)], { ...opts(store), now: JAN5 }), 2);
  assert.equal(store.m.get(k).metadata.frozen, true);
  assert.equal(await freezeCompletedYear("fts-boslo", [rec(DEC + HOUR)], { ...opts(store), now: JAN5 }), null);
  assert.equal(store.m.get(k).data.observations.length, 2);
});

test("records backfilled after the freeze reach the frozen year too, and it stays frozen", async () => {
  const store = memStore();
  const k = historyKey("fts-boslo", year);
  await freezeCompletedYear("fts-boslo", [rec(DEC)], { ...opts(store), now: JAN5 });
  await mergeNoaaRecords("fts-boslo", [rec(DEC + HOUR, { source: "noaa" })], opts(store));
  assert.equal(store.m.get(k).data.observations.length, 2);
  assert.equal(store.m.get(k).metadata.frozen, true);
  assert.equal(store.m.get(KEY).data.observations.length, 1);
});

test("before the freeze, a backfilled day of last year only goes to the hot archive", async () => {
  const store = memStore();
  await mergeNoaaRecords("fts-boslo", [rec(DEC, { source: "noaa" })], opts(store));
  assert.equal(store.m.has(historyKey("fts-boslo", year)), false);
  assert.equal(store.m.get(KEY).data.observations.length, 1);
});
