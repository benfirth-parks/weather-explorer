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

const SERVERS = ["a", "b"];
async function runUntilDone(opts, max = 50) {
  let r;
  for (let i = 0; i < max && !(r?.state.done); i++) r = await runBackfill({ servers: SERVERS, ...opts });
  return r;
}

test("backfill walks back day by day, one server per run, keeps raw messages, merges, stops after empty days", async () => {
  const now = Date.UTC(2026, 11, 19, 22);
  const firstHeld = Date.UTC(2026, 11, 16); // server "b" holds Dec 16 to 18; "a" holds Dec 17 and 18
  const asked = [];
  const fetchImpl = async ({ sinceMs, untilMs, servers }) => {
    assert.equal(untilMs - sinceMs, DAY);
    assert.equal(servers.length, 1);
    asked.push(`${new Date(sinceMs).toISOString().slice(0, 10)} ${servers[0]}`);
    const holds = servers[0] === "b" ? sinceMs >= firstHeld : sinceMs >= firstHeld + DAY;
    return holds ? { host: servers[0], messages: [Buffer.from(FIX["fts-boslo"], "latin1")] } : { host: servers[0], messages: [] };
  };
  const merged = [];
  const merge = async (id, recs) => { merged.push([id, recs.length]); return { added: recs.length }; };
  const blobs = memStore();
  const r = await runUntilDone({ now, env, fetchImpl, merge, blobs });
  assert.equal(r.state.done, true);
  assert.equal(r.state.oldestDay, "2026-12-16");
  assert.equal(r.state.days, 3);
  assert.deepEqual(asked.slice(0, 4), ["2026-12-18 a", "2026-12-17 a", "2026-12-16 a", "2026-12-16 b"]);
  assert.equal(asked.length, 4 + 2 * EMPTY_DAYS_TO_STOP);
  assert.equal(r.state.emptyDays.length, EMPTY_DAYS_TO_STOP);
  assert.equal(blobs.m.get("raw/2026-12-16.json").host, "b");
  assert.equal(blobs.m.get("raw/2026-12-16.json").messages[0], FIX["fts-boslo"]);
  assert.deepEqual(merged[0], ["fts-boslo", 1]);
  const n = asked.length;
  await runBackfill({ now, env, fetchImpl, merge, blobs, servers: SERVERS });
  assert.equal(asked.length, n);
});

test("a server that fails counts as tried; the day is passed over only after every server", async () => {
  const blobs = memStore();
  const fetchImpl = async ({ servers }) => { if (servers[0] === "a") throw new Error("timed out"); return { host: "b", messages: [] }; };
  let r = await runBackfill({ now: Date.UTC(2026, 11, 19), env, fetchImpl, merge: async () => ({}), blobs, servers: SERVERS });
  assert.equal(r.state.emptyStreak, 0);
  assert.match(r.state.tried.a, /failed/);
  r = await runBackfill({ now: Date.UTC(2026, 11, 19), env, fetchImpl, merge: async () => ({}), blobs, servers: SERVERS });
  assert.equal(r.state.emptyStreak, 1);
  assert.equal(r.state.tried, undefined);
});

test("a run skips while another run holds the lease", async () => {
  const blobs = memStore();
  await blobs.setJSON("state.json", { v: 3, nextDayMs: Date.UTC(2026, 11, 18), emptyStreak: 0, done: false, days: 0, messages: 0,
    leaseUntil: new Date(Date.now() + 20000).toISOString() });
  let called = 0;
  const r = await runBackfill({ env, fetchImpl: async () => { called++; return { host: null, messages: [] }; }, merge: async () => ({}), blobs });
  assert.equal(called, 0);
  assert.equal(r.skipped, "another run is working");
});

test("a part day carries on from the newest message on the same server, then moves on", async () => {
  const blobs = memStore();
  const msg = FIX["fts-boslo"];
  const dayMs = Date.UTC(2026, 11, 18);
  const calls = [];
  const fetchImpl = async ({ sinceMs, servers }) => {
    calls.push([sinceMs, servers[0]]);
    if (calls.length === 1) return { host: servers[0], messages: [Buffer.from(msg, "latin1")], complete: false };
    return { host: servers[0], messages: [], complete: true };
  };
  const now = Date.UTC(2026, 11, 19, 22);
  let r = await runBackfill({ now, env, fetchImpl, merge: async () => ({}), blobs, servers: SERVERS });
  assert.equal(r.state.resume.host, "a");
  assert.equal(r.state.nextDayMs, dayMs);
  r = await runBackfill({ now, env, fetchImpl, merge: async () => ({}), blobs, servers: SERVERS });
  assert.ok(calls[1][0] >= dayMs, "second call starts inside the same day");
  assert.equal(calls[1][1], "a");
  assert.equal(r.state.dayCounts["2026-12-18"], 1);
  assert.equal(r.state.nextDayMs, dayMs - DAY);
  assert.equal(blobs.m.get("raw/2026-12-18.json").messages.length, 1);
});

test("an older state re-reads from 12 Dec", async () => {
  const blobs = memStore();
  await blobs.setJSON("state.json", { nextDayMs: Date.UTC(2026, 11, 6), emptyStreak: 0, done: false, days: 12, messages: 5228, oldestDay: "2026-12-07" });
  const asked = [];
  await runBackfill({ env, fetchImpl: async ({ sinceMs }) => { asked.push(sinceMs); return { host: "a", messages: [], complete: true }; }, merge: async () => ({}), blobs, servers: SERVERS });
  assert.equal(asked[0], Date.UTC(2026, 11, 12));
  assert.equal(blobs.m.get("state.json").v, 3);
});

test("a part day whose server keeps timing out is kept as it stands after three tries", async () => {
  const blobs = memStore();
  const dayMs = Date.UTC(2026, 11, 18);
  await blobs.setJSON("state.json", { v: 3, nextDayMs: dayMs, emptyStreak: 0, done: false, days: 0, messages: 0,
    resume: { host: "a", fromMs: dayMs + 20 * 3600e3, messages: 680 } });
  const fetchImpl = async () => { throw new Error("timed out"); };
  let r;
  for (let i = 0; i < 3; i++) r = await runBackfill({ env, fetchImpl, merge: async () => ({}), blobs, servers: SERVERS });
  assert.equal(r.state.nextDayMs, dayMs - DAY);
  assert.equal(r.state.dayCounts["2026-12-18"], 680);
  assert.match(r.state.partDays["2026-12-18"], /680 messages; timed out/);
  assert.equal(r.state.resume, undefined);
});
