import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lrgsTime } from "../netlify/functions/_lrgs.mjs";
import { runBackfill, EMPTY_DAYS_TO_STOP } from "../netlify/functions/_noaa-history.mjs";

const FIX = JSON.parse(readFileSync(new URL("./lrgs-fixture.json", import.meta.url), "utf8"));
const DAY = 86_400_000;
const env = { LRGS_USER: "u", LRGS_PASSWORD: "p" };
const memStore = () => {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : null), setJSON: async (k, v) => { m.set(k, structuredClone(v)); } };
};

test("lrgsTime gives YYYY/DDD HH:MM:SS in UTC", () => {
  assert.equal(lrgsTime(Date.UTC(2026, 10, 2, 15, 4, 5)), "2026/306 15:04:05");
  assert.equal(lrgsTime(Date.UTC(2026, 0, 1)), "2026/001 00:00:00");
});

test("backfill walks back day by day, keeps raw messages, merges, and stops after empty days", async () => {
  const now = Date.UTC(2026, 11, 19, 22);
  const firstHeld = Date.UTC(2026, 11, 16); // servers hold Dec 16, 17 and 18
  const asked = [];
  const fetchImpl = async ({ sinceMs, untilMs, needMessages }) => {
    assert.equal(untilMs - sinceMs, DAY);
    assert.equal(needMessages, true);
    asked.push(new Date(sinceMs).toISOString().slice(0, 10));
    return sinceMs >= firstHeld ? { host: "h", messages: [Buffer.from(FIX["fts-boslo"], "latin1")] } : { host: null, messages: [] };
  };
  const merged = [];
  const merge = async (id, recs) => { merged.push([id, recs.length]); return { added: recs.length }; };
  const blobs = memStore();
  let r;
  for (let i = 0; i < 5 && !(r?.state.done); i++) r = await runBackfill({ now, env, fetchImpl, merge, blobs, budgetMs: 60000 });
  assert.equal(r.state.done, true);
  assert.equal(r.state.oldestDay, "2026-12-16");
  assert.equal(r.state.days, 3);
  assert.deepEqual(asked.slice(0, 3), ["2026-12-18", "2026-12-17", "2026-12-16"]);
  assert.equal(asked.length, 3 + EMPTY_DAYS_TO_STOP);
  assert.ok(blobs.m.has("raw/2026-12-16.json"));
  assert.equal(blobs.m.get("raw/2026-12-16.json").messages[0], FIX["fts-boslo"]);
  assert.deepEqual(merged[0], ["fts-boslo", 1]);
  // Once done, a run fetches nothing more.
  const n = asked.length;
  await runBackfill({ now, env, fetchImpl, merge, blobs });
  assert.equal(asked.length, n);
});

test("a server failure leaves the day to retry next run", async () => {
  const blobs = memStore();
  const fetchImpl = async () => ({ host: null, messages: [], error: "timed out" });
  const r = await runBackfill({ now: Date.UTC(2026, 11, 19), env, fetchImpl, merge: async () => ({}), blobs, budgetMs: 60000 });
  assert.equal(r.state.days, 0);
  assert.equal(r.state.emptyStreak, 0);
});

test("a run skips while another run holds the lease", async () => {
  const blobs = memStore();
  await blobs.setJSON("state.json", { nextDayMs: Date.UTC(2026, 11, 18), emptyStreak: 0, done: false, days: 0, messages: 0,
    leaseUntil: new Date(Date.now() + 20000).toISOString() });
  let called = 0;
  const r = await runBackfill({ env, fetchImpl: async () => { called++; return { host: null, messages: [] }; }, merge: async () => ({}), blobs });
  assert.equal(called, 0);
  assert.equal(r.skipped, "another run is working");
});
