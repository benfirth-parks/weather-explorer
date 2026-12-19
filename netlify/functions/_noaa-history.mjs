/* NOAA history backfill (Ben, 19 Dec 2026: "store the data locally, downloaded from NOAA as far back as possible").
   The hourly sync has merged NOAA LRGS records into the archive since NOAA went live (2 Nov 2026), but the LRGS
   servers keep a few months of older messages too. This walks back one UTC day at a time, asks every LRGS server
   for that day, keeps the raw messages (Blobs store "rockies-noaa-history-v1", raw/<YYYY-MM-DD>.json, so they can
   be decoded again later) and merges the decoded records into each station's archive with the usual feed priority.
   It stops after EMPTY_DAYS_TO_STOP days in a row that no server holds. The state lives in state.json. */
import { getStore } from "@netlify/blobs";
import { fetchLrgsMessages, decodeMessage, LRGS_STATIONS } from "./_lrgs.mjs";
import { mergeNoaaRecords } from "./_weather-archive.mjs";

const STORE = "rockies-noaa-history-v1";
const DAY_MS = 86_400_000;
export const EMPTY_DAYS_TO_STOP = 3;
export const OLDEST_DAY_MS = Date.UTC(2015, 9, 1); // nothing before the Power BI history start is wanted

const store = () => getStore({ name: STORE, consistency: "strong" });
const dayKey = (ms) => `raw/${new Date(ms).toISOString().slice(0, 10)}.json`;
const dayStart = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;

export async function readState() {
  return (await store().get("state.json", { type: "json" })) || null;
}

/* Decodes raw messages into Map stationId -> records. */
export function decodeAll(messages) {
  const byStation = new Map();
  for (const raw of messages) {
    const d = decodeMessage(raw);
    if (!d || !d.records.length) continue;
    if (!byStation.has(d.stationId)) byStation.set(d.stationId, []);
    byStation.get(d.stationId).push(...d.records);
  }
  return byStation;
}

/* One UTC day: fetch from whichever server holds it, keep the raw copy, merge into the archive. */
export async function backfillDay(dayMs, { env = process.env, fetchImpl = fetchLrgsMessages, merge = mergeNoaaRecords, blobs = store(), deadlineMs = 12000 } = {}) {
  const res = await fetchImpl({
    addresses: Object.values(LRGS_STATIONS).map((s) => s.addr),
    sinceMs: dayMs, untilMs: dayMs + DAY_MS, needMessages: true,
    user: env.LRGS_USER, password: env.LRGS_PASSWORD, deadlineMs
  });
  if (!res.messages.length) {
    // Two servers answering "nothing" is a real answer even if another server could not be reached.
    const empties = res.empties?.length || 0;
    return { day: new Date(dayMs).toISOString().slice(0, 10), messages: 0, empties, error: empties >= 2 ? null : res.error || null };
  }
  await blobs.setJSON(dayKey(dayMs), {
    day: new Date(dayMs).toISOString().slice(0, 10), host: res.host, fetchedAt: new Date().toISOString(),
    messages: res.messages.map((m) => Buffer.from(m).toString("latin1"))
  });
  const byStation = decodeAll(res.messages);
  const merged = {};
  for (const [stationId, records] of byStation) merged[stationId] = await merge(stationId, records);
  return { day: new Date(dayMs).toISOString().slice(0, 10), host: res.host, messages: res.messages.length, stations: byStation.size, merged };
}

/* One scheduled run: works back from the oldest day done, as many days as the budget allows. */
/* The scheduler gives up on a scheduled function after ~15 s and calls it again, so a run starts a new day only
   in its first START_DAYS_WITHIN_MS (a day takes ~7 s), and a lease in state.json keeps a retried call from
   working alongside a run that is still going. */
const START_DAYS_WITHIN_MS = 3000;
const LEASE_MS = 25000;

export async function runBackfill({ budgetMs = START_DAYS_WITHIN_MS + 8000, now = Date.now(), env = process.env, blobs, ...opts } = {}) {
  if (!env.LRGS_USER || !env.LRGS_PASSWORD) return { configured: false };
  const t0 = Date.now();
  const s = blobs || store();
  const state = (await s.get("state.json", { type: "json" })) || {
    startedAt: new Date(now).toISOString(),
    // The hourly sync already holds the last day or two; start the walk from yesterday.
    nextDayMs: dayStart(now) - DAY_MS, emptyStreak: 0, done: false, oldestDay: null, days: 0, messages: 0
  };
  if (state.leaseUntil && Date.parse(state.leaseUntil) > Date.now()) return { state, log: [], skipped: "another run is working" };
  if (!state.done) {
    state.leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
    await s.setJSON("state.json", state);
  }
  const log = [];
  while (!state.done && Date.now() - t0 < budgetMs - 8000) {
    if (state.nextDayMs < OLDEST_DAY_MS) { state.done = true; state.stopReason = "reached 2015-10-01"; break; }
    let r;
    try { r = await backfillDay(state.nextDayMs, { env, blobs: s, ...opts }); }
    catch (err) { log.push({ day: new Date(state.nextDayMs).toISOString().slice(0, 10), error: err.message }); break; }
    log.push(r);
    if (r.error && !r.messages) break; // a server failed outright: try the same day next run
    if (r.messages) {
      state.emptyStreak = 0; state.oldestDay = r.day; state.days += 1; state.messages += r.messages;
    } else {
      state.emptyStreak += 1;
      if (state.emptyStreak >= EMPTY_DAYS_TO_STOP) {
        state.done = true; state.finishedAt = new Date().toISOString();
        state.stopReason = `no LRGS server holds the ${EMPTY_DAYS_TO_STOP} days before ${state.oldestDay}`;
      }
    }
    state.nextDayMs -= DAY_MS;
    state.updatedAt = new Date().toISOString();
    await s.setJSON("state.json", state);
  }
  if (state.leaseUntil) {
    delete state.leaseUntil;
    await s.setJSON("state.json", state);
  }
  return { state, log };
}
