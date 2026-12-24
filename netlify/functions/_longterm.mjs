/* Long-term tool, server side: reading a pair's records from the archive, and the per-season daily
   summaries the historic tabs read (Netlify Blobs store "rockies-longterm-v1",
   daily-v2/<pair>/<season>.json). Completed seasons are built once and kept; the current season is
   rebuilt when its file is more than REBUILD_AFTER_MS old. */
import { getStore } from "@netlify/blobs";
import { readArchive, readHistory } from "./_weather-archive.mjs";
import { cleanGaugeSpikes } from "../../assets/gauge-spikes.js";
import { buildPairRows, dailySummary, seasonOf, seasonStartMs, HOUR_MS } from "../../long-term/assets/lt-qc.js";
import { PAIRS, pairStations } from "../../long-term/assets/lt-pairs.js";

export const FIRST_SEASON = "2015-2016"; // the Power BI "Data Historic" table starts 1 Oct 2015
const STORE = "rockies-longterm-v1";
const REBUILD_AFTER_MS = 6 * HOUR_MS;
const LEAD_IN_MS = 30 * HOUR_MS;

const store = () => getStore({ name: STORE, consistency: "strong" });
/* daily-v2: rebuilt with the 20 Dec 2026 audit rules (temp fallback, HN noise floor, spike gap rule).
   daily-v3: per-pair gauge, RH, second temperature, duplicate HS and snow scale (feedback, 20 Dec 2026).
   daily-v4: high-station temperature (tempUp) and Mx dir from the max-gust hour (feedback, 20 Dec 2026).
   daily-v5: low-station temperature alone (tempLo) for the station temperature lines (feedback, 20 Dec 2026).
   daily-v6: wind from the pair's wind station in place of the fallback (Simpson Upper; feedback, 24 Dec 2026). */
const dailyKey = (pairId, season) => `daily-v6/${pairId}/${season}.json`;

/* One station's records for [fromMs, toMs): hot archive plus yearly history files, gauge blips held. */
export async function stationRecords(stationId, fromMs, toMs, archiveCache) {
  const archive = archiveCache?.get(stationId) || await readArchive(stationId);
  archiveCache?.set(stationId, archive);
  const hot = archive.observations || [];
  const hotStart = hot.length ? new Date(hot[0].measurementDateTime).getTime() : Infinity;
  let recs = hot.filter((r) => { const t = new Date(r.measurementDateTime).getTime(); return t >= fromMs - 3 * HOUR_MS && t < toMs; });
  if (fromMs < hotStart) {
    try { recs = (await readHistory(stationId, fromMs, Math.min(toMs, hotStart))).concat(recs); }
    catch (err) { console.warn(JSON.stringify({ event: "longterm-history-read-failed", stationId, error: err.message })); }
  }
  return { records: cleanGaugeSpikes(recs), lastSyncedAt: archive.lastSyncedAt || null };
}

/* Cleaned hourly rows for a pair over [fromMs, toMs), with a 30 h lead-in for the 24 h values. */
export async function pairRows(pair, fromMs, toMs, archiveCache) {
  const ids = pairStations(pair);
  const got = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await stationRecords(id, fromMs - LEAD_IN_MS, toMs, archiveCache)])));
  const rows = buildPairRows(
    got[pair.primary].records, pair.hs2 ? got[pair.hs2].records : [], fromMs, toMs,
    pair.fallback ? got[pair.fallback].records : [],
    {
      precip: pair.precip ? got[pair.precip].records : null, rh: pair.rh ? got[pair.rh].records : null,
      temp2: pair.temp2 ? got[pair.temp2].records : null, hsAlt: pair.hsAlt ? got[pair.hsAlt].records : null,
      wind: pair.wind ? got[pair.wind].records : null,
      snowScale: !!pair.snowScale
    }
  );
  const synced = ids.map((id) => got[id].lastSyncedAt).filter(Boolean).sort();
  return { rows, lastRefresh: synced[0] || null };
}

export function seasonsUpTo(nowMs) {
  const out = [];
  const last = Number(seasonOf(nowMs).slice(0, 4));
  for (let y = Number(FIRST_SEASON.slice(0, 4)); y <= last; y++) out.push(`${y}-${y + 1}`);
  return out;
}

export async function buildSeason(pair, season, archiveCache, now = Date.now()) {
  const from = seasonStartMs(season);
  const to = Math.min(seasonStartMs(`${Number(season.slice(0, 4)) + 1}-x`), Math.ceil(now / HOUR_MS) * HOUR_MS);
  const { rows } = await pairRows(pair, from, to, archiveCache);
  const days = dailySummary(rows.filter((r) => r.hasData));
  const complete = to < now - 3 * 24 * HOUR_MS;
  const doc = { pair: pair.id, season, complete, builtAt: new Date(now).toISOString(), days };
  await store().setJSON(dailyKey(pair.id, season), doc);
  return doc;
}

function stale(doc, now) {
  if (!doc) return true;
  return !doc.complete && now - Date.parse(doc.builtAt || 0) > REBUILD_AFTER_MS;
}

/* All daily rows for a pair. Builds missing or stale seasons while time allows (budgetMs);
   seasons it could not reach are listed in `pending` and filled by the hourly builder. */
export async function loadDaily(pair, { budgetMs = 6000, now = Date.now() } = {}) {
  const t0 = Date.now();
  const seasons = seasonsUpTo(now);
  const docs = await Promise.all(seasons.map((s) => store().get(dailyKey(pair.id, s), { type: "json" }).catch(() => null)));
  const pending = [];
  const cache = new Map();
  for (let i = seasons.length - 1; i >= 0; i--) {
    if (!stale(docs[i], now)) continue;
    if (Date.now() - t0 > budgetMs) { pending.push(seasons[i]); continue; }
    try { docs[i] = await buildSeason(pair, seasons[i], cache, now); }
    catch (err) { console.warn(JSON.stringify({ event: "longterm-build-failed", pair: pair.id, season: seasons[i], error: err.message })); pending.push(seasons[i]); }
  }
  const days = docs.flatMap((d) => (d?.days || []));
  return { days, pending: pending.reverse(), seasons };
}

/* Scheduled builder: works through every pair until the budget runs out. */
export async function buildAll({ budgetMs = 22000, now = Date.now() } = {}) {
  const t0 = Date.now();
  const report = {};
  for (const pair of PAIRS) {
    const left = budgetMs - (Date.now() - t0);
    if (left <= 0) { report[pair.id] = "skipped"; continue; }
    const r = await loadDaily(pair, { budgetMs: left, now });
    report[pair.id] = r.pending.length ? `pending ${r.pending.join(",")}` : "ok";
  }
  return report;
}

/* Drops the stored daily summaries of the given seasons for every pair, so the builder makes them again
   (used after the NOAA history backfill adds records to a season already marked complete). */
export async function invalidateSeasons(seasons) {
  for (const season of seasons) for (const pair of PAIRS) await store().delete(dailyKey(pair.id, season));
}
