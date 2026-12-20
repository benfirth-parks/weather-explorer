/* Japan ski touring page (/japan/, Ben 19 Dec 2026): weather actuals for Hokkaido and Hakuba from the
   Japan Meteorological Agency's AMeDAS network, plus JMA model points for the alpine, where AMeDAS has no
   stations. NOAA's GOES feed does not reach Japan, so this is the page's only source.

   AMeDAS: https://www.jma.go.jp/bosai/amedas/ (free, no key). Each station has a JSON file per 3 hour block
   of Japan time, data/point/<code>/<YYYYMMDD>_<HH>.json with HH = 00, 03 ... 21, holding 10 minute
   observations keyed by JST time "YYYYMMDDHHmmss". Each value is [value, quality flag]; flag 0 is normal.
   JMA keeps about 10 days online, so the scheduled jma-sync keeps a longer archive in Netlify Blobs.
   Snow depth (cm) is reported on the hour only; precipitation10m is the gauge's 10 minute total (mm).
   Wind is m/s and its direction a 16-point code (1 = NNE ... 16 = N, 0 = calm). "gust" is the day's
   highest gust so far (with gustTime), not a per-interval value, so a record carries windSpeedGust only
   in the 10 minutes in which a new daily high was set.

   Model points: JMA MSM / GSM (models=jma_seamless) hourly values via Open-Meteo, at a set elevation. They
   are labelled as model, never as station readings. */

export const JMA_BASE = "https://www.jma.go.jp/bosai/amedas";
export const JST_OFFSET_MS = 9 * 3600000;
export const RETENTION_DAYS = 10; // what JMA keeps online
const BLOCK_MS = 3 * 3600000;

/* Groups follow the touring areas Ben listed (19 Dec 2026).
   elems: what the station measures (from JMA's amedastable.json, checked 19 Dec 2026).
   temp, precip, wind, snow: true when the station reports it. */
export const JMA_STATIONS = {
  /* Group 1 · Asahidake (Daisetsuzan) */
  "jma-12451": { code: "12451", name: "Higashikawa", lat: 43.702, lon: 142.508, elevation: 211, area: "Asahidake road", group: 1, temp: true, precip: true, wind: true, snow: false },
  "jma-12411": { code: "12411", name: "Kamikawa", lat: 43.847, lon: 142.753, elevation: 327, area: "Daisetsuzan north", group: 1, temp: true, precip: true, wind: true, snow: true },
  "jma-12471": { code: "12471", name: "Sounkyo", lat: 43.753, lon: 142.93, elevation: 548, area: "Daisetsuzan east", group: 1, temp: false, precip: true, wind: false, snow: true },
  "jma-12442": { code: "12442", name: "Asahikawa", lat: 43.757, lon: 142.372, elevation: 120, area: "Asahikawa", group: 1, temp: true, precip: true, wind: true, snow: true },
  /* Group 2 · Tokachidake (Sandanyama) */
  "jma-12607": { code: "12607", name: "Shirogane", lat: 43.475, lon: 142.65, elevation: 653, area: "Tokachidake", group: 2, temp: false, precip: true, wind: false, snow: false },
  "jma-12551": { code: "12551", name: "Biei", lat: 43.588, lon: 142.493, elevation: 256, area: "Tokachidake west", group: 2, temp: true, precip: true, wind: true, snow: true },
  "jma-12596": { code: "12596", name: "Kami-Furano", lat: 43.455, lon: 142.465, elevation: 210, area: "Tokachidake / Furano", group: 2, temp: true, precip: true, wind: true, snow: false },
  /* Group 3 · Furano */
  "jma-12626": { code: "12626", name: "Furano", lat: 43.333, lon: 142.4, elevation: 173, area: "Furano", group: 3, temp: true, precip: true, wind: true, snow: true },
  "jma-12632": { code: "12632", name: "Rokugo", lat: 43.302, lon: 142.522, elevation: 317, area: "Furano east", group: 3, temp: true, precip: true, wind: true, snow: false },
  /* Group 4 · Niseko: Mt Yotei and Niseko-Annupuri */
  "jma-16217": { code: "16217", name: "Kutchan", lat: 42.9, lon: 140.757, elevation: 176, area: "Niseko / Yotei", group: 4, temp: true, precip: true, wind: true, snow: true },
  "jma-16286": { code: "16286", name: "Kimobetsu", lat: 42.793, lon: 140.948, elevation: 263, area: "Yotei east", group: 4, temp: true, precip: true, wind: true, snow: true },
  "jma-16281": { code: "16281", name: "Makkari", lat: 42.775, lon: 140.88, elevation: 431, area: "Yotei south", group: 4, temp: true, precip: true, wind: true, snow: false },
  "jma-16272": { code: "16272", name: "Niseko", lat: 42.778, lon: 140.667, elevation: 113, area: "Annupuri south", group: 4, temp: false, precip: true, wind: false, snow: false },
  "jma-16206": { code: "16206", name: "Rankoshi", lat: 42.81, lon: 140.542, elevation: 38, area: "Niseko west", group: 4, temp: true, precip: true, wind: true, snow: true },
  /* Group 5 · Hakuba */
  "jma-48141": { code: "48141", name: "Hakuba", lat: 36.698, lon: 137.862, elevation: 701, area: "Hakuba", group: 5, temp: true, precip: true, wind: true, snow: true },
  "jma-48097": { code: "48097", name: "Otari", lat: 36.822, lon: 137.93, elevation: 553, area: "Hakuba north / Tsugaike", group: 5, temp: false, precip: true, wind: false, snow: true },
  "jma-48146": { code: "48146", name: "Kinasa", lat: 36.69, lon: 137.965, elevation: 774, area: "Hakuba east", group: 5, temp: false, precip: true, wind: false, snow: false },
  "jma-48191": { code: "48191", name: "Omachi", lat: 36.523, lon: 137.833, elevation: 783, area: "Omachi / Kashimayari", group: 5, temp: true, precip: true, wind: true, snow: true },
  /* Group 6 · Myoko */
  "jma-54892": { code: "54892", name: "Tarumoto", lat: 36.89, lon: 138.275, elevation: 637, area: "Myoko east", group: 6, temp: false, precip: true, wind: false, snow: false },
  "jma-48061": { code: "48061", name: "Shinano-Machi", lat: 36.808, lon: 138.197, elevation: 685, area: "Kurohime / Myoko south", group: 6, temp: true, precip: true, wind: true, snow: true },
  "jma-54816": { code: "54816", name: "Sekiyama", lat: 36.933, lon: 138.222, elevation: 349, area: "Myoko north", group: 6, temp: true, precip: true, wind: true, snow: true },
  /* Group 7 · Shiga Kogen: Kasadake (1477 m) and Kusatsu (1224 m) are the only AMeDAS stations at mountain
     elevation in any of the touring areas. */
  "jma-48172": { code: "48172", name: "Kasadake", lat: 36.665, lon: 138.458, elevation: 1477, area: "Shiga Kogen", group: 7, temp: false, precip: true, wind: false, snow: false },
  "jma-42121": { code: "42121", name: "Kusatsu", lat: 36.617, lon: 138.592, elevation: 1224, area: "Shiga Kogen south (Kusatsu)", group: 7, temp: true, precip: true, wind: true, snow: true },
  "jma-48031": { code: "48031", name: "Nozawa Onsen", lat: 36.912, lon: 138.442, elevation: 576, area: "Shiga Kogen north", group: 7, temp: true, precip: true, wind: true, snow: true },
  "jma-48156": { code: "48156", name: "Nagano", lat: 36.662, lon: 138.192, elevation: 418, area: "Nagano", group: 7, temp: true, precip: true, wind: true, snow: true },
};

/* Mountain model points: no AMeDAS station sits at touring elevations except Kasadake and Kusatsu, so each
   area also has JMA model values (MSM 5 km, GSM beyond) for the past hours, via Open-Meteo, at the given
   elevation. Positions are approximate (the model grid is 5 km). */
export const MODEL_POINTS = {
  "jmamodel-asahidake": { name: "Asahidake Sugatami (model)", lat: 43.656, lon: 142.83, elevation: 1600, area: "Asahidake", group: 1, sharesCell: "jmamodel-asahidake-top" },
  "jmamodel-asahidake-top": { name: "Asahidake summit (model)", lat: 43.6636, lon: 142.8542, elevation: 2291, area: "Asahidake", group: 1 },
  "jmamodel-sandanyama": { name: "Sandanyama (model)", lat: 43.438, lon: 142.65, elevation: 1748, area: "Tokachidake", group: 2 },
  "jmamodel-furano": { name: "Furano ski area top (model)", lat: 43.322, lon: 142.335, elevation: 1200, area: "Furano", group: 3 },
  "jmamodel-annupuri": { name: "Niseko Annupuri summit (model)", lat: 42.8606, lon: 140.6567, elevation: 1308, area: "Niseko", group: 4 },
  "jmamodel-yotei": { name: "Mt Yotei summit (model)", lat: 42.8267, lon: 140.8114, elevation: 1898, area: "Yotei", group: 4 },
  "jmamodel-yotei-mid": { name: "Mt Yotei 1200 m (model)", lat: 42.8267, lon: 140.8114, elevation: 1200, area: "Yotei", group: 4, sharesCell: "jmamodel-yotei" },
  "jmamodel-happo": { name: "Happo-ike, Hakuba (model)", lat: 36.709, lon: 137.8, elevation: 2060, area: "Hakuba", group: 5 },
  "jmamodel-karamatsu": { name: "Karamatsu-dake, Hakuba (model)", lat: 36.725, lon: 137.755, elevation: 2696, area: "Hakuba", group: 5 },
  "jmamodel-tenguhara": { name: "Tsugaike Tenguhara (model)", lat: 36.787, lon: 137.818, elevation: 2200, area: "Hakuba", group: 5 },
  "jmamodel-myoko": { name: "Mt Myoko summit (model)", lat: 36.891, lon: 138.114, elevation: 2454, area: "Myoko", group: 6 },
  "jmamodel-myoko-mid": { name: "Mt Myoko 1800 m (model)", lat: 36.891, lon: 138.114, elevation: 1800, area: "Myoko", group: 6, sharesCell: "jmamodel-myoko" },
  "jmamodel-yokoteyama": { name: "Yokoteyama, Shiga Kogen (model)", lat: 36.664, lon: 138.524, elevation: 2307, area: "Shiga Kogen", group: 7 },
};
export const MODEL_PAST_DAYS_MAX = 92;

export const isJmaStation = (id) => Object.prototype.hasOwnProperty.call(JMA_STATIONS, id);
export const isModelPoint = (id) => Object.prototype.hasOwnProperty.call(MODEL_POINTS, id);

/* ---- AMeDAS blocks ---- */
/* The 3 hour JST block holding time t (ms): {date: "YYYYMMDD", hh: "00".."21", start: ms UTC}. */
export function blockFor(t) {
  const j = new Date(t + JST_OFFSET_MS);
  const h = Math.floor(j.getUTCHours() / 3) * 3;
  const date = `${j.getUTCFullYear()}${String(j.getUTCMonth() + 1).padStart(2, "0")}${String(j.getUTCDate()).padStart(2, "0")}`;
  const start = Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate(), h) - JST_OFFSET_MS;
  return { date, hh: String(h).padStart(2, "0"), start };
}
/* Blocks covering [from, to], oldest first. */
export function blocksBetween(from, to) {
  const out = [];
  for (let s = blockFor(from).start; s <= to; s += BLOCK_MS) out.push(blockFor(s));
  return out;
}
export function pointUrl(code, block) {
  return `${JMA_BASE}/data/point/${code}/${block.date}_${block.hh}.json`;
}
/* "20261220061000" JST -> ms UTC */
export function jstKeyToMs(key) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(key);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - JST_OFFSET_MS;
}
/* A value whose quality flag is 0 (normal) or 1 (near normal); anything else is not used. */
function good(pair) {
  if (!Array.isArray(pair)) return null;
  const [v, flag] = pair;
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return null;
  return flag === 0 || flag === 1 ? Number(v) : null;
}
const round1 = (v) => Math.round(v * 10) / 10;
/* 16-point code to degrees the wind blows FROM (1 = NNE 22.5 ... 16 = N 360 -> 0); 0 is calm. */
export function dirFromCode(code) {
  if (code === null || code < 1 || code > 16) return null;
  return (code * 22.5) % 360;
}

/* One block file -> records in the explorer's shape, oldest first. */
export function parsePointBlock(json, station = {}) {
  if (!json || typeof json !== "object") return [];
  const out = [];
  for (const key of Object.keys(json).sort()) {
    const t = jstKeyToMs(key);
    if (!Number.isFinite(t)) continue;
    const o = json[key] || {};
    const rec = { measurementDateTime: new Date(t).toISOString() };
    const temp = good(o.temp);
    if (temp !== null && station.temp !== false) rec.airTempAvg = temp;
    const rh = good(o.humidity);
    if (rh !== null) rec.relativeHumidity = rh;
    const p10 = good(o.precipitation10m);
    if (p10 !== null && station.precip !== false) rec.precipIncr = p10;
    const snow = good(o.snow);
    if (snow !== null && station.snow !== false) rec.snowHeight = snow;
    /* JMA's own snowfall totals (cm), on the hour at snow-depth stations (audit, 20 Dec 2026). */
    const s24 = good(o.snow24h);
    if (s24 !== null && station.snow !== false) rec.jmaSnow24h = s24;
    const s1 = good(o.snow1h);
    if (s1 !== null && station.snow !== false) rec.jmaSnow1h = s1;
    /* Sunshine (hours of bright sun in the last hour), on the hour where the station measures it. */
    const sun = good(o.sun1h);
    if (sun !== null && /0000$/.test(key)) rec.sun1h = sun;
    const wind = good(o.wind);
    if (wind !== null && station.wind !== false) {
      rec.windSpeedAvg = round1(wind * 3.6);
      const dir = dirFromCode(good(o.windDirection));
      if (dir !== null) rec.windDirAvg = dir;
    }
    /* A gust set within this 10 minute interval (the day's new high). */
    const gust = good(o.gust);
    const gt = o.gustTime;
    if (gust !== null && station.wind !== false && gt && Number.isFinite(gt.hour) && Number.isFinite(gt.minute)) {
      const j = new Date(t + JST_OFFSET_MS);
      const gustAt = Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate(), gt.hour, gt.minute) - JST_OFFSET_MS;
      if (gustAt > t - 600000 && gustAt <= t) rec.windSpeedGust = round1(gust * 3.6);
    }
    if (Object.keys(rec).length > 1) out.push(rec);
  }
  return out;
}

/* Fetch one block; [] when JMA has no file (404: not yet written, or older than it keeps). */
export async function fetchBlock(id, block, { fetchImpl = fetch } = {}) {
  const st = JMA_STATIONS[id];
  if (!st) return [];
  const res = await fetchImpl(pointUrl(st.code, block), { headers: { "user-agent": "weather-explorer (Netlify function)" } });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`JMA ${res.status} for ${id} ${block.date}_${block.hh}`);
  return parsePointBlock(await res.json(), st);
}

/* Run tasks with at most n at a time. */
export async function pool(items, n, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      try { results[i] = await worker(items[i], i); } catch (e) { results[i] = e; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  return results;
}

/* Records for [from, to] straight from JMA (only the last RETENTION_DAYS are online). */
export async function fetchLive(id, from, to = Date.now(), opts = {}) {
  const earliest = to - RETENTION_DAYS * 86400000;
  const blocks = blocksBetween(Math.max(from, earliest), to);
  const parts = await pool(blocks, opts.concurrency || 12, (b) => fetchBlock(id, b, opts));
  const errors = parts.filter((p) => p instanceof Error);
  if (errors.length === parts.length && parts.length) throw errors[0];
  return mergeRecords(...parts.filter(Array.isArray));
}

/* Merge record lists by time (later lists win for the same time), oldest first. */
export function mergeRecords(...lists) {
  const map = new Map();
  for (const list of lists) for (const r of list || []) {
    if (!r || !r.measurementDateTime) continue;
    map.set(r.measurementDateTime, { ...(map.get(r.measurementDateTime) || {}), ...r });
  }
  return [...map.values()].sort((a, b) => (a.measurementDateTime < b.measurementDateTime ? -1 : 1));
}

/* ---- Archive (Netlify Blobs store japan-weather-archive-v1): one file per station per UTC month ---- */
export const STORE_NAME = "japan-weather-archive-v1";
export const monthKey = (id, t) => { const d = new Date(t); return `stations/${id}/${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}.json`; };
export function monthKeysBetween(id, from, to) {
  const keys = [];
  const d = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1));
  while (d.getTime() <= to) { keys.push(monthKey(id, d.getTime())); d.setUTCMonth(d.getUTCMonth() + 1); }
  return keys;
}
/* Split records into their month files. */
export function byMonth(id, records) {
  const out = new Map();
  for (const r of records) {
    const k = monthKey(id, Date.parse(r.measurementDateTime));
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(r);
  }
  return out;
}

/* ---- Model points ---- */
/* Free-air levels used for the model points' wind (audit, 20 Dec 2026). The model's 10 m wind sits on its
   smoothed 5 km terrain and runs far too light on the ridges (Karamatsu-dake 9 km/h at 10 m against 45-58 km/h
   at 700 hPa), so a model point's wind is the free-air wind interpolated to its elevation between these
   pressure levels, using their geopotential heights. Open-Meteo has no 750 hPa wind for this model. */
export const WIND_LEVELS = [850, 800, 700];
export function modelUrl(id, pastDays) {
  const p = MODEL_POINTS[id];
  if (!p) return null;
  const lv = WIND_LEVELS.flatMap((l) => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]);
  const q = new URLSearchParams({
    latitude: p.lat, longitude: p.lon, elevation: p.elevation,
    hourly: ["temperature_2m", "relative_humidity_2m", "precipitation", "snowfall", "wind_speed_10m", "wind_direction_10m", ...lv].join(","),
    models: "jma_seamless", past_days: Math.max(1, Math.min(MODEL_PAST_DAYS_MAX, pastDays)), forecast_days: 1,
    timezone: "UTC", wind_speed_unit: "kmh",
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}
/* Free-air wind at elevation z (m) from the pressure-level values at hour i: speed interpolated linearly in
   height between the two levels around z (held at the end levels outside them), direction from the nearer
   level. Returns {speed, dir, level} or null. */
export function freeAirWind(h, i, z) {
  const num = (a) => (Array.isArray(a) && a[i] !== null && a[i] !== undefined && Number.isFinite(Number(a[i])) ? Number(a[i]) : null);
  const lv = WIND_LEVELS.map((l) => ({ l, z: num(h[`geopotential_height_${l}hPa`]), s: num(h[`wind_speed_${l}hPa`]), d: num(h[`wind_direction_${l}hPa`]) }))
    .filter((v) => v.z !== null && v.s !== null).sort((a, b) => a.z - b.z);
  if (!lv.length) return null;
  if (z <= lv[0].z) return { speed: lv[0].s, dir: lv[0].d, level: lv[0].l };
  const top = lv.at(-1);
  if (z >= top.z) return { speed: top.s, dir: top.d, level: top.l };
  for (let k = 0; k < lv.length - 1; k++) {
    const a = lv[k], b = lv[k + 1];
    if (z >= a.z && z <= b.z) {
      const f = b.z === a.z ? 0 : (z - a.z) / (b.z - a.z);
      const near = f < 0.5 ? a : b;
      return { speed: Math.round((a.s + (b.s - a.s) * f) * 10) / 10, dir: near.d, level: near.l };
    }
  }
  return null;
}
/* Open-Meteo hourly JSON -> records up to `now`. Precipitation is the total for the hour ending at the time.
   windSpeedAvg / windDirAvg are the free-air wind at the point's elevation (see WIND_LEVELS); the 10 m wind is
   kept as windSpeed10m. snowfallModel is the model's snowfall for the hour (cm). */
export function modelRecords(json, now = Date.now(), elevation = null) {
  const h = json && json.hourly;
  if (!h || !Array.isArray(h.time)) return [];
  const num = (a, i) => (Array.isArray(a) && a[i] !== null && a[i] !== undefined && Number.isFinite(Number(a[i])) ? Number(a[i]) : null);
  const out = [];
  h.time.forEach((iso, i) => {
    const t = Date.parse(iso + "Z");
    if (!Number.isFinite(t) || t > now) return;
    const rec = { measurementDateTime: new Date(t).toISOString() };
    const temp = num(h.temperature_2m, i); if (temp !== null) rec.airTempAvg = temp;
    const rh = num(h.relative_humidity_2m, i); if (rh !== null) rec.relativeHumidity = rh;
    const p = num(h.precipitation, i); if (p !== null) rec.precipIncr = p;
    const sf = num(h.snowfall, i); if (sf !== null) rec.snowfallModel = sf;
    const w10 = num(h.wind_speed_10m, i); if (w10 !== null) rec.windSpeed10m = w10;
    const fa = Number.isFinite(elevation) ? freeAirWind(h, i, elevation) : null;
    if (fa) {
      rec.windSpeedAvg = fa.speed; rec.windLevel = fa.level;
      if (fa.dir !== null) rec.windDirAvg = fa.dir;
    } else {
      if (w10 !== null) rec.windSpeedAvg = w10;
      const d = num(h.wind_direction_10m, i); if (d !== null) rec.windDirAvg = d;
    }
    if (Object.keys(rec).length > 1) out.push(rec);
  });
  return out;
}
export async function fetchModel(id, hours, { fetchImpl = fetch, now = Date.now() } = {}) {
  const url = modelUrl(id, Math.ceil(hours / 24) + 1);
  if (!url) return [];
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status} for ${id}`);
  const from = now - hours * 3600000;
  return modelRecords(await res.json(), now, MODEL_POINTS[id].elevation).filter((r) => Date.parse(r.measurementDateTime) >= from);
}
