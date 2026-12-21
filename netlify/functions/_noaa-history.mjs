/* NOAA history backfill (Ben, 19 Dec 2026: "store the data locally, downloaded from NOAA as far back as possible").
   The hourly sync has merged NOAA LRGS records into the archive since NOAA went live (2 Nov 2026), but the LRGS
   servers keep a few months of older messages too. This walks back one UTC day at a time, asks every LRGS server
   for that day, keeps the raw messages (Blobs store "rockies-noaa-history-v1", raw/<YYYY-MM-DD>.json, so they can
   be decoded again later) and merges the decoded records into each station's archive with the usual feed priority.
   It stops after EMPTY_DAYS_TO_STOP days in a row that no server holds. The state lives in state.json. */
import { getStore } from "@netlify/blobs";
import { fetchLrgsMessages, decodeMessage, goesTime, LRGS_STATIONS, LRGS_SERVERS } from "./_lrgs.mjs";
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

/* Part of one UTC day from one server, from `fromMs` (the day's start, or where the last run stopped). The
   server streams older days slowly, so a run often gets only part of a day before its deadline; `complete`
   says whether the server reached the end of the day, and `lastMs` is the newest message time received. */
export async function backfillDay(dayMs, host, { fromMs = dayMs, env = process.env, fetchImpl = fetchLrgsMessages, merge = mergeNoaaRecords, blobs = store(), deadlineMs = 9000 } = {}) {
  const day = new Date(dayMs).toISOString().slice(0, 10);
  let res;
  try {
    res = await fetchImpl({
      addresses: Object.values(LRGS_STATIONS).map((s) => s.addr),
      sinceMs: fromMs, untilMs: dayMs + DAY_MS, servers: [host],
      user: env.LRGS_USER, password: env.LRGS_PASSWORD, deadlineMs
    });
  } catch (err) {
    return { day, host, messages: 0, error: err?.message || String(err) };
  }
  const complete = res.complete !== false;
  if (!res.messages.length) return { day, host, messages: 0, complete };
  const raw = res.messages.map((m) => Buffer.from(m).toString("latin1"));
  const prev = fromMs > dayMs ? await blobs.get(dayKey(dayMs), { type: "json" }) : null;
  const seen = new Set(prev?.messages || []);
  await blobs.setJSON(dayKey(dayMs), {
    day, host, fetchedAt: new Date().toISOString(), complete,
    messages: [...(prev?.messages || []), ...raw.filter((m) => !seen.has(m))]
  });
  const lastMs = Math.max(...res.messages.map((m) => goesTime(Buffer.from(m).subarray(8, 19).toString("latin1"))).filter(Number.isFinite));
  const byStation = decodeAll(res.messages);
  const merged = {};
  for (const [stationId, records] of byStation) merged[stationId] = await merge(stationId, records);
  return { day, host, messages: res.messages.length, stations: byStation.size, complete, lastMs, merged };
}

/* One scheduled run asks ONE server about the current day, so it ends well inside the scheduler's ~15 s (a slow
   or silent server used to push a run past the function limit before it could save anything). A day is passed
   over once every server has said it holds nothing (or could not be reached); a lease in state.json keeps a
   retried call from working alongside a run that is still going. */
const LEASE_MS = 25000;
/* State version 3 re-reads from 12 Dec 2026: before it, older days were cut off after the first block (69
   messages) because the server streams them slowly. Merges are idempotent, so re-reading is safe. */
const STATE_VERSION = 3;
const REREAD_FROM_MS = Date.UTC(2026, 11, 12);

export async function runBackfill({ now = Date.now(), env = process.env, blobs, servers = LRGS_SERVERS, ...opts } = {}) {
  if (!env.LRGS_USER || !env.LRGS_PASSWORD) return { configured: false };
  const s = blobs || store();
  let state = await s.get("state.json", { type: "json" });
  if (!state) {
    // The hourly sync already holds the last day or two; start the walk from yesterday.
    state = { v: STATE_VERSION, startedAt: new Date(now).toISOString(), nextDayMs: dayStart(now) - DAY_MS, emptyStreak: 0, done: false, oldestDay: null, days: 0, messages: 0 };
  } else if ((state.v || 1) < STATE_VERSION) {
    state.v = STATE_VERSION;
    state.nextDayMs = Math.max(state.nextDayMs, REREAD_FROM_MS);
    Object.assign(state, { done: false, emptyStreak: 0 });
    for (const k of ["tried", "resume", "leaseUntil", "finishedAt", "stopReason"]) delete state[k];
  }
  if (state.done) return { state, log: [] };
  if (state.leaseUntil && Date.parse(state.leaseUntil) > Date.now()) return { state, log: [], skipped: "another run is working" };
  if (state.nextDayMs < OLDEST_DAY_MS) {
    Object.assign(state, { done: true, stopReason: "reached 2015-10-01", finishedAt: new Date().toISOString() });
    await s.setJSON("state.json", state);
    return { state, log: [] };
  }
  state.leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();
  await s.setJSON("state.json", state);

  const tried = state.tried || {};
  const host = state.resume?.host || servers.find((h) => !tried[h]);
  const r = await backfillDay(state.nextDayMs, host, { env, blobs: s, fromMs: state.resume?.fromMs, ...opts });
  const slow = !r.messages && !r.complete && (!r.error || !!state.resume);
  if (slow && ((state.slow ||= {})[host] = (state.slow[host] || 0) + 1) < 3) {
    // The server sent nothing before the deadline but did not say the day is done: ask it again next run.
  } else if (r.messages && !r.complete) {
    // Part of the day: carry on from the newest message next run, on the same server.
    state.resume = { host, fromMs: Math.max(r.lastMs + 1000, state.resume?.fromMs || state.nextDayMs), messages: (state.resume?.messages || 0) + r.messages };
  } else if (r.messages || state.resume) {
    // Day done; or, with a part day whose server stopped answering three times, kept as it stands.
    const total = (state.resume?.messages || 0) + r.messages;
    if (state.resume && !r.messages && !r.complete) (state.partDays ||= {})[r.day] = `${total} messages; ${r.error || "no answer"}`;
    Object.assign(state, { emptyStreak: 0, oldestDay: r.day, days: state.days + 1, messages: state.messages + total });
    (state.dayCounts ||= {})[r.day] = total;
    state.nextDayMs -= DAY_MS;
    delete state.tried; delete state.resume; delete state.slow;
  } else {
    tried[host] = r.error ? `failed: ${r.error}` : slow ? "no answer" : "empty";
    state.tried = tried;
    if (servers.every((h) => tried[h])) {
      state.emptyStreak += 1;
      (state.emptyDays ||= []).push({ day: r.day, servers: tried });
      state.nextDayMs -= DAY_MS;
      delete state.tried; delete state.slow;
      if (state.emptyStreak >= EMPTY_DAYS_TO_STOP) {
        state.done = true; state.finishedAt = new Date().toISOString();
        state.stopReason = `no LRGS server holds the ${EMPTY_DAYS_TO_STOP} days before ${state.oldestDay}`;
      }
    }
  }
  state.updatedAt = new Date().toISOString();
  delete state.leaseUntil;
  await s.setJSON("state.json", state);
  return { state, log: [r] };
}
