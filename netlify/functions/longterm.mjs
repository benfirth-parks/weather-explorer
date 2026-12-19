/* GET /api/longterm?pair=<id>&from=<ISO>&to=<ISO>
   Cleaned hourly rows for one Power BI station pair (long-term tool, /long-term/).
   Reads the same archive as /api/fts (NOAA LRGS first, then FTS360, then Avalanche Canada),
   including the yearly history files for older windows, and applies the report's cleaning
   rules (long-term/assets/lt-qc.js). Windows are capped at one season of hourly rows. */
import { readArchive, readHistory } from "./_weather-archive.mjs";
import { cleanGaugeSpikes } from "../../assets/gauge-spikes.js";
import { buildPairRows, HOUR_MS } from "../../long-term/assets/lt-qc.js";
import { pairById, pairStations } from "../../long-term/assets/lt-pairs.js";

export const MAX_WINDOW_HOURS = 370 * 24;
const LEAD_IN_HOURS = 30;

const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", ...extra }
});

async function stationRecords(stationId, fromMs, toMs) {
  const archive = await readArchive(stationId);
  const hot = archive.observations || [];
  const hotStart = hot.length ? new Date(hot[0].measurementDateTime).getTime() : Infinity;
  let recs = hot.filter((r) => { const t = new Date(r.measurementDateTime).getTime(); return t >= fromMs - 3 * HOUR_MS && t < toMs; });
  if (fromMs < hotStart) {
    try { recs = (await readHistory(stationId, fromMs, Math.min(toMs, hotStart))).concat(recs); }
    catch (err) { console.warn(JSON.stringify({ event: "longterm-history-read-failed", stationId, error: err.message })); }
  }
  return { records: cleanGaugeSpikes(recs), lastSyncedAt: archive.lastSyncedAt || null, firstHot: hot[0]?.measurementDateTime || null };
}

export function parseWindow(params, now = Date.now()) {
  const toMs = params.get("to") ? new Date(params.get("to")).getTime() : now;
  const fromMs = params.get("from") ? new Date(params.get("from")).getTime() : toMs - 14 * 24 * HOUR_MS;
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) return { error: "Invalid from/to" };
  if (toMs - fromMs > MAX_WINDOW_HOURS * HOUR_MS) return { error: `Window longer than ${MAX_WINDOW_HOURS / 24} days` };
  return { fromMs: Math.floor(fromMs / HOUR_MS) * HOUR_MS, toMs: Math.ceil(toMs / HOUR_MS) * HOUR_MS };
}

export default async (request) => {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
  const params = new URL(request.url).searchParams;
  const pair = pairById(params.get("pair"));
  if (!pair) return json({ error: "Invalid pair" }, 400);
  const w = parseWindow(params);
  if (w.error) return json({ error: w.error }, 400);
  try {
    const leadFrom = w.fromMs - LEAD_IN_HOURS * HOUR_MS;
    const ids = pairStations(pair);
    const got = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await stationRecords(id, leadFrom, w.toMs)])));
    const rows = buildPairRows(
      got[pair.primary].records, pair.hs2 ? got[pair.hs2].records : [], w.fromMs, w.toMs,
      pair.fallback ? got[pair.fallback].records : []
    );
    const synced = ids.map((id) => got[id].lastSyncedAt).filter(Boolean).sort();
    return json({
      pair: pair.id, name: pair.name, stations: { primary: pair.primary, hs2: pair.hs2, fallback: pair.fallback },
      from: new Date(w.fromMs).toISOString(), to: new Date(w.toMs).toISOString(),
      lastRefresh: synced[0] || null, rows
    }, 200, { "Cache-Control": rows.length ? "public, max-age=60, s-maxage=300, stale-while-revalidate=600" : "no-store" });
  } catch (err) {
    console.error(err);
    return json({ error: "Long-term data unavailable", details: err.message }, 500);
  }
};

export const config = { path: "/api/longterm" };
