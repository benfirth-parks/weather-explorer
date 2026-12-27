/* Forecast against measured precipitation, 24 hours to 07:00 Alberta time, at the stations with a gauge.
   Forecast: what each model gave a day ahead (Open-Meteo previous runs, precipitation_previous_day1), so it is the
   number the team had in hand the morning before, not a later correction. Measured: the station's own gauge by
   the site's HW rules (assets/pair-comparison-data.js hourlyGauge). A day the gauge did not cover, or was not
   reporting, has no measured value rather than a low one. */
import { hourlyGauge, gaugeOfflinePeriods } from "../../assets/pair-comparison-data.js";
import { cleanGaugeSpikes } from "../../assets/gauge-spikes.js";

const HOUR = 3600000, DAY = 24 * HOUR;
export const CHECK_STATIONS = [
  { id: "fts-sunshine", name: "Sunshine Village", latitude: 51.08888, longitude: -115.75452, elevation: 2200 },
  { id: "fts-bowprecip", name: "Bow Summit AB gauge", latitude: 51.712, longitude: -116.481, elevation: 2040 },
  { id: "fts-pikarun", name: "Pika Run", latitude: 51.442, longitude: -116.217, elevation: 2200 },
  { id: "fts-vermillion", name: "Vermillion Crossing", latitude: 51.0194, longitude: -115.9766, elevation: 1310 },
];
export const CHECK_MODELS = [
  { id: "gem_hrdps_continental", name: "HRDPS" },
  { id: "gem_regional", name: "RDPS" },
  { id: "gem_global", name: "GDPS" },
  { id: "gfs_seamless", name: "GFS" },
  { id: "ecmwf_ifs025", name: "ECMWF" },
];
export const CHECK_DAYS = 7;
export const MIN_GAUGE_HOURS = 20; // of 24
/* Extra days fetched so a gauge that stopped before the week can still be recognised. */
const LEAD_DAYS = 5;

/* The last 07:00 Alberta time (13:00 UTC; UTC-6 all year) at or before `now`. */
export function lastSeven(now) {
  return Math.floor((now - 13 * HOUR) / DAY) * DAY + 13 * HOUR;
}

export function forecastCheckUrl(stations = CHECK_STATIONS) {
  const list = (k) => stations.map((s) => s[k]).join(",");
  const q = new URLSearchParams({
    latitude: list("latitude"), longitude: list("longitude"), elevation: list("elevation"),
    hourly: "precipitation_previous_day1", models: CHECK_MODELS.map((m) => m.id).join(","),
    past_days: String(CHECK_DAYS + LEAD_DAYS + 1), forecast_days: "1", timezone: "UTC", timeformat: "unixtime",
  });
  return `https://previous-runs-api.open-meteo.com/v1/forecast?${q}`;
}

/* One model's hours as [{x: hour end (ms), y: mm}], missing hours left out. */
function modelPoints(answer, model) {
  const h = answer?.hourly, v = h?.[`precipitation_previous_day1_${model}`];
  if (!Array.isArray(h?.time) || !Array.isArray(v)) return [];
  return h.time.map((t, i) => ({ x: t * 1000, y: v[i] })).filter((p) => typeof p.y === "number" && Number.isFinite(p.y));
}
const round1 = (v) => Math.round(v * 10) / 10;
const inside = (from, to) => (p) => p.x > from && p.x <= to;
const sum = (pts) => pts.reduce((a, p) => a + p.y, 0);

/* "above" / "below" when the gauge is 1 mm or more outside the models' range, otherwise "within". */
export function verdict(measured, range) {
  if (measured === null || !range) return null;
  if (measured >= range.max + 1) return "above";
  if (measured <= range.min - 1) return "below";
  return "within";
}

/* Open-Meteo answers an unbroken row of zeros for some model and place pairs (GFS at Pika Run, Dec 2026). A model
   with nothing at all over the whole fetch, while the others average DEAD_MODEL_MM or more, is left out. */
export const DEAD_MODEL_MM = 5;
function dropDeadModels(models) {
  const totals = models.map((m) => sum(m.points));
  return models.map((m, i) => {
    const others = totals.filter((_, k) => k !== i && models[k].points.length);
    const mean = others.reduce((a, b) => a + b, 0) / (others.length || 1);
    return totals[i] === 0 && mean >= DEAD_MODEL_MM ? { ...m, points: [] } : m;
  });
}

/* The station's days, newest first. `observations` null: its archive could not be read. */
export function checkStation(observations, answer, now) {
  const end = lastSeven(now), first = end - CHECK_DAYS * DAY;
  const models = dropDeadModels(CHECK_MODELS.map((m) => ({ name: m.name, points: modelPoints(answer, m.id) })));
  const records = cleanGaugeSpikes(observations || []);
  const gauge = hourlyGauge(records, first - HOUR, end);
  const rdps = models.find((m) => m.name === "RDPS").points;
  const offline = gaugeOfflinePeriods(records, rdps, end);
  return Array.from({ length: CHECK_DAYS }, (_, i) => {
    const to = end - i * DAY, from = to - DAY;
    const perModel = models.map((m) => {
      const pts = m.points.filter(inside(from, to));
      return { name: m.name, mm: pts.length === 24 ? round1(sum(pts)) : null };
    });
    const known = perModel.map((m) => m.mm).filter((v) => v !== null);
    const range = known.length ? { min: Math.min(...known), max: Math.max(...known) } : null;
    const read = gauge.filter(inside(from, to));
    const down = offline.some((p) => p.start < to && (p.end === null || p.end > from));
    const reason = !observations ? "unavailable" : down ? "offline" : read.length < MIN_GAUGE_HOURS ? "gaps" : null;
    const measured = reason ? null : round1(sum(read));
    return { to, measured, reason, models: perModel, range, verdict: verdict(measured, range) };
  });
}

/* { end, stations: [{id, name, elevation, days}] }, or null when the forecasts could not be fetched. */
export async function forecastCheck({ now = Date.now(), fetchImpl = fetch, readArchive }) {
  const [answers, archives] = await Promise.all([
    fetchImpl(forecastCheckUrl(), { signal: AbortSignal.timeout(12000) })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .catch((e) => { console.warn(JSON.stringify({ event: "forecast-check-fetch-failed", error: e.message })); return null; }),
    Promise.all(CHECK_STATIONS.map((s) => readArchive(s.id).then((a) => a.observations || null).catch(() => null))),
  ]);
  if (!Array.isArray(answers) || answers.length !== CHECK_STATIONS.length) return null;
  const since = now - (CHECK_DAYS + LEAD_DAYS + 2) * DAY;
  return {
    end: lastSeven(now),
    stations: CHECK_STATIONS.map(({ id, name, elevation }, i) => ({
      id, name, elevation,
      days: checkStation(archives[i]?.filter((r) => Date.parse(r.measurementDateTime) >= since) ?? null, answers[i], now),
    })),
  };
}
