import { getStore } from "@netlify/blobs";
import { fetchBackup, isBackupRecord, newestFtsTime, AVCAN_ONLY_STATION_IDS } from "./_avcan.mjs";
import { fetchNoaaRecords, LRGS_STATIONS, NOAA_SOURCE } from "./_lrgs.mjs";
import { cleanGaugeSpikes } from "../../assets/gauge-spikes.js";

const STORE_NAME = "rockies-weather-archive-v1";
const RETENTION_MS = Math.round(3 * 365.25 * 24 * 60 * 60 * 1000);
export const INITIAL_SEED_HOURS = 720;
const SYNC_OVERLAP_HOURS = 30;

export const STATIONS = {
  "fts-boslo": "6160c6b964699463087281d9",
  "fts-boulder": "6160c6b964699463087281db",
  "fts-bosup": "6160c6b964699463087281dc",
  "fts-vermillion": "6160c6b964699463087281e0",
  "fts-whymper": "6160c6b964699463087281e3",
  "fts-sunshine": "6160c6b964699463087281e8",
  "fts-vulture": "6160c6b964699463087281e9",
  "fts-stanley": "6160c6b964699463087281ea",
  "fts-lakelouise": "6160c6b964699463087281eb",
  "fts-bowsummit": "6160c6b964699463087281ec",
  "fts-castle": "6160c6b964699463087281ef",
  "fts-simplo": "6160c6b964699463087281fa",
  "fts-bowprecip": "6160c6ba6469946308728202",
  "fts-lookout": "6160c6b964699463087281e7",
  "fts-simpup": "6160c6ba6469946308728203",
  "fts-pikarun": "61e09ba56a379f48b21582f6",
  "fts-skoki": "61e09ba56a379f48b21582f7",
  "fts-maligne": "6160c6b36469946308727b36",
  "fts-jasperqd1": "6160c6b964699463087281d0",
  "fts-coleman": "6160c6b36469946308727b25",
  "fts-dorothy": "6160c6b36469946308727b1b",
  "fts-devona": "6160c6b36469946308727b1a",
  "fts-saskcrossing": "6160c6b36469946308727b30",
  "fts-rangercreek": "6160c6b36469946308727b2a",
  "fts-bigbend": "6160c6a964699463087271e7",
  "fts-tangleridge": "6160c6b36469946308727bca"
};

/* Every station the archive keeps: FTS360 stations plus NOAA-only ones
   (Waterton, U Sask) and Avalanche Canada-only ones (Kananaskis). */
export const ALL_STATION_IDS = [...new Set([...Object.keys(STATIONS), ...Object.keys(LRGS_STATIONS), ...Object.keys(AVCAN_ONLY_STATION_IDS)])];
export const isKnownStation = (stationId) => ALL_STATION_IDS.includes(stationId);

/* Hours of NOAA messages each scheduled sync asks for; overlap covers missed runs. */
const NOAA_SYNC_HOURS = 6;

function archiveStore() {
  return getStore(STORE_NAME);
}

function archiveKey(stationId) {
  return `stations/${stationId}.json`;
}

/* ---- Long-term history ----
   The hot archive (stations/<id>.json) keeps a rolling 3 years and is what
   the hourly sync reads and writes. Older records live in immutable
   per-year files, history/<id>/<YYYY>.json, written once by the historical
   import and then by freezeCompletedYear() each January — so data that
   rolls out of the 3-year window is never lost. Reads prefer the hot
   archive wherever it has coverage. */
export const RETENTION_HOURS = Math.floor(RETENTION_MS / 3_600_000);
export const MAX_REQUEST_HOURS = 20 * 8766;

export function historyKey(stationId, year) {
  return `history/${stationId}/${year}.json`;
}

export async function readHistory(stationId, fromMs, toMs) {
  const store = archiveStore();
  const out = [];
  const y0 = new Date(fromMs).getUTCFullYear();
  const y1 = new Date(toMs).getUTCFullYear();
  for (let y = y0; y <= y1; y += 1) {
    const data = await store.get(historyKey(stationId, y), { type: "json" });
    const obs = Array.isArray(data?.observations) ? data.observations : [];
    for (const rec of obs) {
      const t = new Date(rec.measurementDateTime).getTime();
      if (t >= fromMs && t < toMs) out.push(rec);
    }
  }
  return out;
}

/* Copy last year's records from the hot archive into history once the year
   is complete (after Jan 3 UTC, so the sync overlap has settled). Runs on
   every sync but only writes until the year file is marked frozen. A file
   that an import had already started is merged with, not taken as done. */
export async function freezeCompletedYear(stationId, observations, { now = Date.now(), store = updateStore(), ...opts } = {}) {
  const year = new Date(now).getUTCFullYear() - 1;
  if (now < Date.UTC(year + 1, 0, 3)) return null;
  const existing = await store.getMetadata(historyKey(stationId, year));
  if (existing?.metadata?.frozen) return null;
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  const rows = observations.filter((r) => {
    const t = new Date(r.measurementDateTime).getTime();
    return t >= start && t < end;
  });
  if (!rows.length) return null;
  const doc = await updateHistory(stationId, year, (started) => {
    const byTs = new Map();
    for (const rec of [...(started?.observations || []), ...rows]) {
      const k = new Date(rec.measurementDateTime).toISOString();
      byTs.set(k, combine(byTs.get(k), { ...rec, measurementDateTime: k }));
    }
    const all = [...byTs.values()].sort((x, z) => new Date(x.measurementDateTime) - new Date(z.measurementDateTime));
    return {
      ...started, stationId, year, source: "hot-archive-freeze",
      frozenAt: new Date(now).toISOString(), observationCount: all.length, observations: all
    };
  }, { store, ...opts, metadata: { frozen: true } });
  return doc.observationCount;
}

/* Thin a record series to fixed buckets of `stepHours` for long windows so
   responses stay well under the function payload limit. Means for levels,
   min/max for extremes, last value for running totals, sum for increments,
   vector mean for direction. */
const MEAN_FIELDS = ["airTempAvg", "relativeHumidity", "windSpeedAvg", "snowHeight", "swIn", "swOut", "lwIn", "lwOut"];
export function downsample(records, stepHours) {
  if (!(stepHours > 1)) return records;
  const step = stepHours * 3_600_000;
  const buckets = new Map();
  for (const r of records) {
    const t = new Date(r.measurementDateTime).getTime();
    if (!Number.isFinite(t)) continue;
    const k = Math.floor(t / step) * step;
    let b = buckets.get(k);
    if (!b) { b = { sums: {}, counts: {}, rec: { measurementDateTime: new Date(k).toISOString() }, u: 0, v: 0, dn: 0 }; buckets.set(k, b); }
    for (const f of MEAN_FIELDS) {
      const x = r[f];
      if (typeof x === "number" && Number.isFinite(x)) { b.sums[f] = (b.sums[f] || 0) + x; b.counts[f] = (b.counts[f] || 0) + 1; }
    }
    const take = (f, fn) => {
      const x = r[f];
      if (typeof x !== "number" || !Number.isFinite(x)) return;
      b.rec[f] = b.rec[f] === undefined ? x : fn(b.rec[f], x);
    };
    take("airTempMin", Math.min);
    take("airTempMax", Math.max);
    take("windSpeedGust", Math.max);
    take("newSnow", Math.max);
    take("precipTotal", (_, x) => x);
    take("windDirPeak", (_, x) => x);
    take("precipIncr", (a, x) => a + x);
    if (typeof r.windDirAvg === "number" && Number.isFinite(r.windDirAvg)) {
      const rad = (r.windDirAvg * Math.PI) / 180;
      b.u += Math.sin(rad); b.v += Math.cos(rad); b.dn += 1;
    }
  }
  const out = [];
  for (const k of [...buckets.keys()].sort((a, c) => a - c)) {
    const b = buckets.get(k);
    for (const f of MEAN_FIELDS) {
      if (b.counts[f]) b.rec[f] = Math.round((b.sums[f] / b.counts[f]) * 100) / 100;
    }
    if (b.dn) b.rec.windDirAvg = Math.round(((Math.atan2(b.u, b.v) * 180) / Math.PI + 360) % 360);
    if (typeof b.rec.precipIncr === "number") b.rec.precipIncr = Math.round(b.rec.precipIncr * 100) / 100;
    out.push(b.rec);
  }
  return out;
}

function asNumber(value) {
  if (value === undefined || value === null || value === "" || value === "/////" || value === "///") {
    return null;
  }
  const parsed = Number(String(value).trim().replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function csvLine(line) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const character = line[i];
    if (character === "\"") {
      if (quoted && line[i + 1] === "\"") {
        cell += character;
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function canonical(value) {
  return String(value || "").replace(/^\uFEFF/, "").trim().replace(/^"|"$/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function field(row, aliases) {
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const wanted = canonical(alias);
    const key = keys.find((candidate) => canonical(candidate) === wanted);
    if (key !== undefined) {
      const value = asNumber(row[key]);
      if (value !== null) return value;
    }
  }
  return null;
}

/* Locate the CSV header row. FTS360 prepends metadata lines before the real
   header, so we scan for the first row that has both a date-like column AND at
   least one sensor column. The sensor whitelist deliberately covers the short
   codes AND the long "Avg X" / "Peak X" wordings a station may use, so a
   config that publishes only e.g. "Date, AvgTemp, AvgWindSpeed, PeakWindSpeed"
   is still recognised as the header. */
function findHeaderIndex(lines) {
  const measurementTokens = new Set([
    "temp", "ta", "ta2", "airtemp", "airtemperature",
    "atcavg", "atcmin", "atcmax",
    "avgt", "avgtemp", "avgtemperature", "averagetemp", "averagetemperature",
    "avgairtemp", "avgairtemperature", "averageairtemp", "averageairtemperature",
    "meantemp", "meantemperature",
    "hs", "hscm", "sd", "sd2", "sdcm", "depth", "snowheight", "snowdepth",
    "hn", "hn24", "newsnow",
    "pc", "pc1", "hw", "precip", "preciptotal", "precipitationtotal",
    "precipincrement", "precipincr", "rain", "rainfall", "raintotal",
    "ws", "wspd", "windspeed", "avgws", "peakws",
    "avgwspd", "avgwindspeed", "averagewindspeed", "averagewspd",
    "meanwspd", "meanwindspeed",
    "gust", "windgust", "mxspd", "maxwind", "maxwindspeed", "maxwspd",
    "peakwind", "peakwindspeed", "peakwspd", "peakgust",
    "wd", "avgwd", "peakwd",
    "dir", "mxdir", "winddir", "winddirection",
    "avgdir", "avgwinddir", "avgwinddirection", "averagewinddir", "averagewinddirection",
    "peakdir", "peakwinddir", "peakwinddirection",
    "rh", "rhavg", "relativehumidity",
    "avgrh", "averagerh", "averagerelativehumidity"
  ]);
  return lines.findIndex((line) => {
    const headers = csvLine(line).map(canonical);
    const hasDate = headers.some((name) => ["date", "datetime", "timestamp"].includes(name));
    const hasMeasurement = headers.some((name) => measurementTokens.has(name));
    return hasDate && hasMeasurement;
  });
}

function parseFtsCsv(text) {
  const lines = String(text || "").split(/\r?\n/).filter((line) => line.trim() !== "");
  const headerIndex = findHeaderIndex(lines);
  if (headerIndex < 0 || headerIndex >= lines.length - 1) return [];

  const headers = csvLine(lines[headerIndex]).map((value) => String(value).replace(/^\uFEFF/, "").trim().replace(/^"|"$/g, ""));
  const observations = [];

  for (const line of lines.slice(headerIndex + 1)) {
    const cells = csvLine(line);
    if (cells.length < 2) continue;
    const row = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? "";
    });

    const rawTime = row.Date ?? row.date ?? row.DateTime ?? row.Timestamp ?? row.timestamp;
    const date = new Date(rawTime);
    if (!rawTime || !Number.isFinite(date.getTime())) continue;

    const record = { measurementDateTime: date.toISOString() };
    const assign = (name, aliases) => {
      const value = field(row, aliases);
      if (value !== null) record[name] = value;
    };

    /* Aliases are matched via canonical() which strips punctuation and case,
       so "Avg Wind Speed", "Avg_Wind_Speed", "AvgWindSpeed", and "avg-wind-speed"
       all resolve to the same key. Only the wording variants need to be listed. */
    /* ATCAvg / ATCMin / ATCMax = Air Temperature (Celsius) Avg/Min/Max, the
       header names FTS360 uses for Coleman, Big Bend, and Tangle Ridge. */
    assign("airTempAvg", [
      "ATCAvg", "ATC Avg", "ATC_Avg",
      "Temp", "TA", "TA2",
      "AirTemp", "Air Temp", "Air Temperature",
      "AvgT", "AvgTemp", "Avg Temp", "Avg Temperature",
      "Average Temp", "Average Temperature",
      "Avg Air Temp", "Avg Air Temperature",
      "Average Air Temp", "Average Air Temperature",
      "MeanTemp", "Mean Temperature"
    ]);
    assign("airTempMin", ["ATCMin", "ATC Min", "ATC_Min", "TempMin", "Min Temp", "Minimum Temperature", "Air Temp Min"]);
    assign("airTempMax", ["ATCMax", "ATC Max", "ATC_Max", "TempMax", "Max Temp", "Maximum Temperature", "Air Temp Max"]);
    assign("snowHeight", ["HS", "HS_cm", "SDcm", "SD", "SD2", "Depth", "Snow Height", "Snow Height cm", "Snow Depth", "Snow Depth cm"]);
    assign("newSnow", ["HN24", "HN_24", "HN", "NewSnow", "New Snow", "Rn_1", "SW"]);
    assign("precipTotal", ["HW", "PC", "Precip", "PrecipTotal", "Precip Total", "Precipitation Total", "Accumulated Precipitation", "Rain Total"]);
    assign("precipIncr", ["PC_1", "PC1", "PrecipIncrement", "Precip Increment", "Precipitation Increment", "Rain", "Rainfall", "Rn_1"]);
    /* AvgWS / PeakWS / AvgWD / PeakWD / RHAvg = the actual header names
       FTS360 uses for these avalanche-safety stations. */
    assign("windSpeedAvg", [
      "AvgWS", "Avg WS", "AvgWspd", "Avg Wspd",
      "Wspd", "WS", "WindSpeed", "Wind Speed",
      "AvgWindSpeed", "Avg Wind Speed",
      "Average Wind Speed", "Average Wspd",
      "MeanWspd", "Mean Wind Speed"
    ]);
    assign("windSpeedGust", [
      "PeakWS", "Peak WS", "Peak Wspd", "PeakWspd",
      "Peak Wind", "PeakWind", "Peak Wind Speed", "Peak Gust", "PeakGust",
      "Mx_Spd", "MxSpd", "Mx Spd", "Max Spd",
      "Gust", "WindGust", "Wind Gust",
      "Max Wind", "Max Wind Speed", "MaxWspd", "Max Wspd",
      "Wspd Peak", "Wind Speed Peak"
    ]);
    assign("windDirAvg", [
      "AvgWD", "Avg WD", "AvgWDir", "Avg WDir",
      "Dir", "Mx_Dir", "MxDir", "WindDir", "Wind Dir", "Wind Direction",
      "AvgDir", "Avg Dir", "AvgWindDir", "Avg Wind Dir", "Avg Wind Direction",
      "Average Wind Dir", "Average Wind Direction"
    ]);
    assign("windDirPeak", [
      "PeakWD", "Peak WD", "Peak Dir", "PeakDir", "Peak Wind Dir", "Peak Wind Direction"
    ]);
    assign("relativeHumidity", [
      "RHAvg", "RH Avg", "RH_Avg",
      "Rh", "RH", "RelativeHumidity", "Relative Humidity",
      "AvgRh", "Avg Rh", "Avg RH", "Average Rh", "Average Relative Humidity"
    ]);
    observations.push(record);
  }

  return observations;
}

async function fetchFtsRaw(stationId, startDate, endDate = new Date()) {
  const stationHexId = STATIONS[stationId];
  if (!stationHexId) throw new Error(`Unsupported station: ${stationId}`);
  if (!process.env.FTS360_TOKEN) throw new Error("Missing FTS360_TOKEN");

  const url = new URL("https://fts360api.com/data/v1/agencies/450/records/csv");
  url.searchParams.set("stationIds", stationHexId);
  url.searchParams.set("startDate", startDate.toISOString());
  url.searchParams.set("endDate", endDate.toISOString());

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.FTS360_TOKEN}` }
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`FTS360 ${response.status}: ${text.slice(0, 200)}`);
  return text;
}

async function fetchFts(stationId, startDate, endDate = new Date()) {
  const text = await fetchFtsRaw(stationId, startDate, endDate);
  return parseFtsCsv(text);
}

/* Diagnostic: return the raw CSV header row + a sample data row so we can see
   exactly which sensor columns a station publishes without dumping the whole
   archive. Used by /api/fts-inspect. */
export async function inspectStationHeaders(stationId, hours = 48) {
  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - hours * 60 * 60 * 1000);
  const text = await fetchFtsRaw(stationId, startDate, endDate);
  const lines = String(text || "").split(/\r?\n/).filter((line) => line.trim() !== "");
  const headerIndex = findHeaderIndex(lines);
  const preHeader = headerIndex > 0 ? lines.slice(0, headerIndex) : [];
  const headers = headerIndex >= 0 ? csvLine(lines[headerIndex]).map((v) => String(v).replace(/^\uFEFF/, "").trim().replace(/^"|"$/g, "")) : [];
  const sampleRows = headerIndex >= 0 ? lines.slice(headerIndex + 1, headerIndex + 4).map((line) => {
    const cells = csvLine(line);
    const row = {};
    headers.forEach((header, index) => { row[header] = cells[index] ?? ""; });
    return row;
  }) : [];
  return {
    stationId,
    stationHexId: STATIONS[stationId],
    windowStart: startDate.toISOString(),
    windowEnd: endDate.toISOString(),
    lineCount: lines.length,
    headerIndex,
    preHeaderLines: preHeader,
    headers,
    sampleRows
  };
}

export async function readArchive(stationId) {
  const data = await archiveStore().get(archiveKey(stationId), { type: "json" });
  if (!data || !Array.isArray(data.observations)) {
    return { stationId, observations: [], lastSyncedAt: null, retainedYears: 3 };
  }
  return data;
}

/* Feed priority for one timestamp: NOAA, then FTS360, then Avalanche Canada.
   - A higher source over Avalanche Canada replaces the backup record outright.
   - NOAA and FTS360 for the same time are combined: NOAA's values win and
     FTS360 fills any field NOAA did not send. The record keeps source "noaa"
     and is marked ftsSeen so the FTS360 request window stays right.
   - Avalanche Canada never overrides NOAA or FTS360. */
const rank = (r) => (r.source === NOAA_SOURCE ? 3 : isBackupRecord(r) ? 1 : 2);
/* Weather fields an Avalanche Canada record can carry. A NOAA record with none of them is a radiation-only
   reading (Burstall Pass, East End of Rundle: shortwave from NOAA GOES, weather from Avalanche Canada, Group 6),
   so the two are joined rather than one replacing the other (Ben, 5 Dec 2026: the radiation records had been
   wiping those stations' weather, leaving their rows blank). */
const WEATHER_FIELDS = ["snowHeight", "airTempAvg", "airTempMax", "airTempMin", "windSpeedAvg", "windSpeedGust", "windDirAvg", "windDirPeak", "relativeHumidity"];
const hasWeather = (r) => WEATHER_FIELDS.some((f) => typeof r[f] === "number" && Number.isFinite(r[f]));

function combine(prev, record) {
  if (!prev) return record.source === NOAA_SOURCE ? record : { ...record };
  const a = rank(prev), b = rank(record);
  if (b === 1 && a > 1) return hasWeather(prev) ? prev : { ...record, ...prev };
  if (a === 1 && b > 1) return hasWeather(record) ? record : { ...prev, ...record };
  if (a === b) return { ...prev, ...record };
  // NOAA and FTS360
  const noaa = a === 3 ? prev : record, fts = a === 3 ? record : prev;
  return { ...fts, ...noaa, source: NOAA_SOURCE, ftsSeen: true };
}

export function mergeAndPrune(existing, incoming) {
  const cutoff = Date.now() - RETENTION_MS;
  const byTimestamp = new Map();
  for (const record of [...existing, ...incoming]) {
    const timestamp = new Date(record.measurementDateTime).getTime();
    if (!Number.isFinite(timestamp) || timestamp < cutoff) continue;
    const key = new Date(timestamp).toISOString();
    byTimestamp.set(key, combine(byTimestamp.get(key), { ...record, measurementDateTime: key }));
  }
  return [...byTimestamp.values()].sort((a, b) => new Date(a.measurementDateTime) - new Date(b.measurementDateTime));
}

/* Read, change and save one station's archive as a single step. The hourly sync, a page visit that finds the
   archive stale, the GitHub fallback and the NOAA backfill can all work on the same file. The save only goes
   through if the file is still the version that was read; otherwise it is read again and `change` runs on the
   newer copy, so no writer drops records another one has just added. Needs @netlify/blobs 10 or later: older
   versions ignore onlyIfMatch and onlyIfNew without saying so.
   `change(archive)` returns { observations, extra } and may run more than once. */
const updateStore = () => getStore({ name: STORE_NAME, consistency: "strong" });
export async function updateArchive(stationId, change, { store = updateStore(), tries = 6, waitMs = 150 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const got = await store.getWithMetadata(archiveKey(stationId), { type: "json" });
    const current = got?.data && Array.isArray(got.data.observations)
      ? got.data
      : { stationId, observations: [], lastSyncedAt: null, retainedYears: 3 };
    const { observations, extra = {} } = await change(current);
    const next = {
      archiveVersion: 1,
      stationId,
      retainedYears: 3,
      lastSyncedAt: new Date().toISOString(),
      observationCount: observations.length,
      ...extra,
      observations
    };
    const saved = await store.setJSON(archiveKey(stationId), next, got?.etag ? { onlyIfMatch: got.etag } : { onlyIfNew: true });
    if (saved?.modified) return next;
    if (attempt >= tries) throw new Error(`Archive ${stationId} kept changing; not saved after ${tries} tries`);
    await new Promise((resolve) => setTimeout(resolve, waitMs * 2 ** (attempt - 1) * (0.5 + Math.random())));
  }
}

/* The same for a yearly history file; `change(doc)` gets null when there is none and returns the new document. */
async function updateHistory(stationId, year, change, { store = updateStore(), tries = 6, waitMs = 150, metadata: extraMetadata } = {}) {
  const key = historyKey(stationId, year);
  for (let attempt = 1; ; attempt += 1) {
    const got = await store.getWithMetadata(key, { type: "json" });
    const next = change(got?.data ?? null);
    if (!next) return null;
    const metadata = { ...got?.metadata, ...extraMetadata };
    const saved = await store.setJSON(key, next, { metadata, ...(got?.etag ? { onlyIfMatch: got.etag } : { onlyIfNew: true }) });
    if (saved?.modified) return next;
    if (attempt >= tries) throw new Error(`History ${stationId} ${year} kept changing; not saved after ${tries} tries`);
    await new Promise((resolve) => setTimeout(resolve, waitMs * 2 ** (attempt - 1) * (0.5 + Math.random())));
  }
}

/* Merges NOAA records fetched outside the hourly sync (the history backfill, _noaa-history.mjs) into a station's
   archive, with the same feed priority. Records older than the hot archive's 3 years go to the yearly history
   file instead, merged with what it holds. */
export async function mergeNoaaRecords(stationId, records, opts = {}) {
  if (!records.length) return { added: 0 };
  const now = Date.now();
  const cutoff = now - RETENTION_MS;
  const time = (r) => new Date(r.measurementDateTime).getTime();
  const hot = records.filter((r) => time(r) >= cutoff);
  let added = 0;
  if (hot.length) {
    await updateArchive(stationId, (archive) => {
      const observations = mergeAndPrune(archive.observations, hot);
      added = observations.length - archive.observations.length;
      const { observations: _o, observationCount: _c, ...rest } = archive;
      return { observations, extra: { ...rest, lastNoaaBackfillAt: new Date().toISOString() } };
    }, opts);
  }
  /* Records older than the hot archive go to the yearly file. So do records of a finished year that is still in
     the hot archive once its file has been frozen (3 January), or they would be missing from the permanent copy. */
  const byYear = new Map();
  for (const r of records) {
    const y = new Date(r.measurementDateTime).getUTCFullYear();
    if (time(r) >= cutoff && y >= new Date(now).getUTCFullYear()) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(r);
  }
  for (const [year, rows] of byYear) {
    const old = rows.filter((r) => time(r) < cutoff);
    let grew = 0;
    await updateHistory(stationId, year, (doc) => {
      if (!doc && !old.length) return null; // not frozen yet: the freeze will take these from the hot archive
      const base = doc || { stationId, year, source: "noaa-backfill", observations: [] };
      const byTs = new Map();
      for (const rec of [...base.observations, ...(doc ? rows : old)]) {
        const k = new Date(rec.measurementDateTime).toISOString();
        byTs.set(k, combine(byTs.get(k), { ...rec, measurementDateTime: k }));
      }
      const observations = [...byTs.values()].sort((x, z) => new Date(x.measurementDateTime) - new Date(z.measurementDateTime));
      grew = old.length ? observations.length - base.observations.length : 0; // hot records are counted above
      return { ...base, observationCount: observations.length, observations };
    }, opts);
    added += grew;
  }
  return { added };
}

export async function syncStation(stationId, seedHours = INITIAL_SEED_HOURS, noaa = []) {
  const archive = await readArchive(stationId);
  // Only records FTS360 delivered count here, so FTS360 is asked for the whole gap.
  const newestTime = newestFtsTime(archive.observations);
  const start = Number.isFinite(newestTime)
    ? new Date(newestTime - SYNC_OVERLAP_HOURS * 60 * 60 * 1000)
    : new Date(Date.now() - seedHours * 60 * 60 * 1000);

  let incoming = [];
  let ftsError = null;
  if (STATIONS[stationId]) {
    try {
      incoming = await fetchFts(stationId, start);
    } catch (err) {
      // With NOAA records in hand an FTS360 failure only loses the fallback.
      if (!noaa.length) throw err;
      ftsError = err?.message || String(err);
      console.warn(JSON.stringify({ event: "fts-fetch-failed", stationId, error: ftsError }));
    }
  }
  let backup = [];
  try {
    backup = await fetchBackup(stationId, mergeAndPrune(archive.observations, [...incoming, ...noaa]));
  } catch (err) {
    console.warn(JSON.stringify({ event: "avcan-backup-failed", stationId, error: err?.message || String(err) }));
  }
  // The feeds are fetched; merge them into whatever the archive holds by now.
  const saved = await updateArchive(stationId, (current) => ({
    observations: mergeAndPrune(mergeAndPrune(current.observations, [...incoming, ...noaa]), backup),
    extra: {
      lastFtsRequestStart: start.toISOString(),
      lastFtsRecordCount: incoming.length,
      lastNoaaRecordCount: noaa.length,
      lastBackupRecordCount: backup.length
    }
  }));
  try {
    await freezeCompletedYear(stationId, saved.observations);
  } catch (err) {
    console.warn(JSON.stringify({ event: "history-freeze-failed", stationId, error: err?.message || String(err) }));
  }
  return {
    stationId, fetched: incoming.length, noaa: noaa.length, backup: backup.length,
    ...(ftsError ? { ftsError } : {}),
    retained: saved.observationCount, lastSyncedAt: saved.lastSyncedAt
  };
}

/* Sync every station in parallel with Promise.allSettled so a single
   station's failure does not kill the whole batch. Returns a structured
   result object suitable for JSON responses and logs. Used by both the
   scheduled `fts-sync` function and the token-gated `fts-sync-manual`
   webhook so the two share exactly one code path. */
export async function syncAllStations({ seedHours = INITIAL_SEED_HOURS, noaaHours = NOAA_SYNC_HOURS } = {}) {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  // One NOAA session for all stations, shared by every station's sync.
  const noaaPromise = fetchNoaaRecords({ sinceHours: noaaHours, deadlineMs: noaaHours > 12 ? 22000 : 15000 })
    .catch((err) => {
      console.warn(JSON.stringify({ event: "noaa-fetch-failed", error: err?.message || String(err) }));
      return { configured: true, error: err?.message || String(err), byStation: new Map() };
    });
  const settled = await Promise.allSettled(
    ALL_STATION_IDS.map(async (stationId) => {
      const noaa = await noaaPromise;
      return syncStation(stationId, seedHours, noaa.byStation.get(stationId) || []);
    })
  );
  const noaa = await noaaPromise;

  const results = settled.map((r, i) => {
    const stationId = ALL_STATION_IDS[i];
    if (r.status === "fulfilled") return { stationId, ok: true, ...r.value };
    return { stationId, ok: false, error: r.reason?.message || String(r.reason) };
  });

  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;
  const durationMs = Date.now() - startMs;

  return {
    event: "fts-archive-sync",
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs,
    total: results.length,
    succeeded,
    failed,
    noaa: noaa.configured
      ? { host: noaa.host || null, messages: noaa.messageCount || 0, error: noaa.error || null }
      : { configured: false },
    results
  };
}

export function selectHours(archive, requestedHours) {
  const maximumHours = Math.floor(RETENTION_MS / 3_600_000);
  const hours = Math.min(Math.max(Number(requestedHours) || 24, 1), maximumHours);
  const cutoff = Date.now() - hours * 60 * 60 * 1000;
  /* Gauge rises that fall back within 2 h are held at the earlier level (assets/gauge-spikes.js) before the
     window is cut, so a blip at the window's edge is still recognised. The stored archive is not changed. */
  const recent = archive.observations.filter((record) => new Date(record.measurementDateTime).getTime() >= cutoff - 3 * 60 * 60 * 1000);
  return cleanGaugeSpikes(recent).filter((record) => new Date(record.measurementDateTime).getTime() >= cutoff);
}
