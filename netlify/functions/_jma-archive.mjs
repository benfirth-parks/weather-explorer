/* Archive side of the Japan page: keeps AMeDAS records in Netlify Blobs past the ~10 days JMA serves,
   and answers /api/jma from the archive plus a live top-up. See _jma.mjs for the data itself. */
import { getStore } from "@netlify/blobs";
import {
  JMA_STATIONS, MODEL_POINTS, MODEL_PAST_DAYS_MAX, RETENTION_DAYS, STORE_NAME, blocksBetween, fetchBlock, fetchLive, fetchModel,
  mergeRecords, monthKeysBetween, byMonth, pool,
} from "./_jma.mjs";

const HOUR = 3600000;
/* Each run fetches the newest blocks for every station and walks back through older ones JMA still holds,
   a few per station per run, until RETENTION_DAYS are archived. */
const RECENT_BLOCKS = 2;
const BACKFILL_BLOCKS_PER_RUN = 6;

const store = () => getStore(STORE_NAME);

async function readJson(s, key, fallback) {
  try { const v = await s.get(key, { type: "json" }); return v ?? fallback; } catch { return fallback; }
}

export async function readArchive(id, from, to, s = store()) {
  const parts = await Promise.all(monthKeysBetween(id, from, to).map((k) => readJson(s, k, [])));
  return mergeRecords(...parts).filter((r) => { const t = Date.parse(r.measurementDateTime); return t >= from && t <= to; });
}

async function writeRecords(s, id, records) {
  for (const [key, list] of byMonth(id, records)) {
    const merged = mergeRecords(await readJson(s, key, []), list);
    await s.setJSON(key, merged);
  }
}

/* One sync run over every AMeDAS station. */
export async function syncJma({ now = Date.now(), fetchImpl = fetch } = {}) {
  const s = store();
  const state = await readJson(s, "state.json", { backfilledTo: {} });
  state.backfilledTo = state.backfilledTo || {};
  const earliest = now - RETENTION_DAYS * 86400000 + 3 * HOUR;
  const summary = { at: new Date(now).toISOString(), stations: 0, records: 0, failed: [] };
  await pool(Object.keys(JMA_STATIONS), 4, async (id) => {
    try {
      const all = blocksBetween(earliest, now);
      const recent = all.slice(-RECENT_BLOCKS);
      const doneTo = state.backfilledTo[id] ?? now; // oldest block start already fetched
      const older = all.filter((b) => b.start < doneTo && !recent.includes(b)).slice(-BACKFILL_BLOCKS_PER_RUN);
      const blocks = [...older, ...recent];
      const parts = await pool(blocks, 4, (b) => fetchBlock(id, b, { fetchImpl }));
      const ok = parts.filter(Array.isArray);
      if (!ok.length && parts.length) throw parts[0];
      const records = mergeRecords(...ok);
      if (records.length) await writeRecords(s, id, records);
      if (older.length) state.backfilledTo[id] = Math.min(doneTo, older[0].start);
      else if (state.backfilledTo[id] === undefined) state.backfilledTo[id] = recent[0]?.start ?? now;
      summary.stations++;
      summary.records += records.length;
    } catch (e) {
      summary.failed.push(`${id}: ${e.message}`);
    }
  });
  /* Model points (audit, 20 Dec 2026): keep the last day of each run, so the record outlasts Open-Meteo's
     92 days. A later run's value for the same hour replaces an earlier one. */
  summary.models = 0;
  await pool(Object.keys(MODEL_POINTS), 4, async (id) => {
    try {
      const records = await fetchModel(id, 30, { fetchImpl, now });
      if (records.length) await writeRecords(s, id, records);
      summary.models++;
    } catch (e) {
      summary.failed.push(`${id}: ${e.message}`);
    }
  });
  state.lastSync = summary.at;
  await s.setJSON("state.json", state);
  summary.succeeded = summary.stations > 0;
  return summary;
}

/* Records for /api/jma: archive, topped up live from JMA for whatever the archive lacks in the last
   RETENTION_DAYS (new deploys, the newest minutes before the next sync). Model points come straight
   from Open-Meteo. */
export async function recordsFor(id, hours, { now = Date.now(), fetchImpl = fetch } = {}) {
  if (MODEL_POINTS[id]) {
    /* Live from Open-Meteo for what it still serves, the archive for anything older. */
    const from = now - hours * HOUR;
    const liveHours = Math.min(hours, (MODEL_PAST_DAYS_MAX - 1) * 24);
    const live = await fetchModel(id, liveHours, { fetchImpl, now });
    if (hours <= liveHours) return live;
    let archived = [];
    try { archived = await readArchive(id, from, now); } catch { archived = []; }
    return mergeRecords(archived, live).filter((r) => Date.parse(r.measurementDateTime) >= from);
  }
  if (!JMA_STATIONS[id]) throw new Error("Unknown station");
  const from = now - hours * HOUR;
  let archived = [];
  try { archived = await readArchive(id, from, now); } catch { archived = []; }
  const liveFloor = now - RETENTION_DAYS * 86400000;
  const lastT = archived.length ? Date.parse(archived.at(-1).measurementDateTime) : null;
  const firstT = archived.length ? Date.parse(archived[0].measurementDateTime) : null;
  const gaps = [];
  if (lastT === null) gaps.push([Math.max(from, liveFloor), now]);
  else {
    if (now - lastT > 20 * 60000) gaps.push([lastT, now]);
    if (firstT > from + HOUR && firstT > liveFloor) gaps.push([Math.max(from, liveFloor), firstT]);
  }
  const live = [];
  for (const [a, b] of gaps) {
    if (b <= a) continue;
    try { live.push(await fetchLive(id, a, b, { fetchImpl })); } catch (e) { if (!archived.length) throw e; }
  }
  return mergeRecords(archived, ...live).filter((r) => Date.parse(r.measurementDateTime) >= from);
}
