/* Long-term tool: the cleaning rules of the "FTS Data Visitor Safety v3" Power BI report, ported so the
   web version shows the same numbers. Shared by the browser and netlify/functions/longterm.mjs.

   Input: hourly archive records for the two stations of a pair (field names as in the archive:
   airTempAvg, snowHeight, precipTotal ...). Output: one row per hour, oldest first, with the Power BI
   column names in camelCase. Times are UTC ISO strings; "local" means the site clock, UTC-6.

   Rules (Power Query steps of "Data This Season" / "Data Historic", and their DAX columns), with the
   changes from the 20 Dec 2026 audit marked *:
   - HS outside -4..300 cm is not snow depth: null.                         ("Replaced HS")
   - dHs1 = HS minus the last accepted HS (within 6 h); outside +-15 cm it
     is a spike, so that hour's HS is null.                                 ("filter ΔHS_1hr")
   * After a gap the allowed jump grows by 2.5 cm per hour since the last
     accepted HS (Power BI accepted anything after 6 h). Sensors stuck on an
     error value (Bow Summit sends 220.9 for hours) were let through.
   - errorHs = 350 where HS is null (drawn as a marker strip on the graph). ("add HS error column")
   - HS gaps are then filled with the last good value (hsFilled).           ("hs error filled with previous")
   * hnFiltered = new snow in the hour: the 3 h median of HS must rise at
     least 2 cm above the level last counted from (which follows HS down as
     it settles). Power BI counted every 1 cm sensor wobble, about 3x the
     real new snow. Filled hours add 0; nothing is counted across a gap over 6 h.
   - hn24Filtered = sum of hnFiltered over the 24 h ending at that hour.     (measure HN24filtered)
   - dHs24 = HS minus HS 24 h earlier, when both are present.               (ΔHS_24hr)
   - h2o1 = gauge increment for the hour; below 0 or *above 30 mm (Power BI: 100) null. ("Replaced H2O_1hr")
   - h2o24 = 24 h gauge total, shown at 06:00 local only, 0 at 07:00 when
     the station has a gauge.                                               ("Replaced H2O_24hr")
   - HS_2 is the second station's depth, with the same range and spike rules.
   * Temp high/low: the station's hourly min/max, else the hourly mean (the NOAA messages of these
     stations carry only the mean); tHlFromAvg marks those hours. fb marks hours where temperature
     or wind came from the fallback station.
   * tempUp / tempLo: the hourly mean temperature at the high (HS_2) station and at the low (treeline or
     snow) station alone, no fallback: the graphs' and tables' temp high and temp low (Ben, 20 Dec 2026).
   * mxDir: when no gust direction is sent, the hour's wind direction (mxDirFromAvg).
   * Extra sources per pair (lt-pairs.js, Ben's feedback 20 Dec 2026): the gauge station for h2o1/h2o24
     (precip), the RH station (rh), a second mean temperature (tempAvg2), a duplicate depth sensor
     (hsAlt, same range and spike rules as HS_2) and Sunshine's snow scale (sw, mm water equivalent).
   Road temperature/RH are not in the archive, so they are not produced. */

export const HOUR_MS = 3_600_000;
export const SITE_OFFSET_MS = -6 * HOUR_MS;
export const HS_MIN = -4;
export const HS_MAX = 300;
export const DHS_1H_MAX = 15;
export const H2O_1H_MAX = 30;
export const DHS_GAP_PER_H = 2.5;
export const HN_MIN_CM = 2;
export const HN_MEDIAN_H = 3;
export const ERROR_HS_MARK = 350;
export const WIND_REFERENCES = [25, 40, 60];
/* Snow scale water equivalent (mm) outside this range is not a reading. */
export const SW_MIN = 0;
export const SW_MAX = 2500;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null));
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

export const localHour = (ms) => new Date(ms + SITE_OFFSET_MS).getUTCHours();

/* Season = 1 July to 30 June, as the report's Year column (YEAR(date-6 mo) & "-" & YEAR(date+6 mo)). */
export function seasonOf(ms) {
  const d = new Date(ms + SITE_OFFSET_MS);
  const y = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${y}-${y + 1}`;
}
export function seasonStartMs(season) {
  const y = Number(String(season).slice(0, 4));
  return Date.UTC(y, 6, 1) - SITE_OFFSET_MS;
}

export const validHs = (v) => (v != null && v >= HS_MIN && v <= HS_MAX ? v : null);

/* Index records by whole UTC hour. Later records for the same hour win. */
export function byHour(records) {
  const m = new Map();
  for (const r of records || []) {
    const t = new Date(r.measurementDateTime).getTime();
    if (!Number.isFinite(t)) continue;
    m.set(Math.floor(t / HOUR_MS) * HOUR_MS, r);
  }
  return m;
}

/* Hourly gauge increment: the archive's precipIncr when sent, else the rise in precipTotal.
   A drop in precipTotal is a gauge emptying, not negative precipitation. */
function gaugeIncrement(rec, prevRec) {
  const inc = num(rec?.precipIncr);
  if (inc != null) return inc;
  const a = num(rec?.precipTotal), b = num(prevRec?.precipTotal);
  if (a == null || b == null) return null;
  return a - b;
}

/* Largest HS change accepted after `gapMs` since the last accepted value. */
export const jumpAllowed = (gapMs) => (gapMs <= 6 * HOUR_MS ? DHS_1H_MAX : DHS_1H_MAX + DHS_GAP_PER_H * (gapMs / HOUR_MS));
const median = (vals) => {
  const s = [...vals].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/* Range and spike rule for a depth series fed hour by hour (used for HS_2). */
export function depthFilter() {
  let last = null, lastT = -Infinity;
  return (t, raw) => {
    let v = validHs(raw);
    if (v != null && last != null && Math.abs(v - last) > jumpAllowed(t - lastT)) v = null;
    if (v != null) { last = v; lastT = t; }
    return v;
  };
}

/**
 * Build the cleaned hourly rows for one pair.
 * @param {object[]} primary   archive records of the main station (temps, wind, RH, HS, precip)
 * @param {object[]} secondary archive records of the HS_2 station (may be empty)
 * @param {number} fromMs first hour to return (rows before it are used only as lead-in)
 * @param {number} toMs   end, exclusive
 * @param {object[]} [fallback] records used for temp/wind/RH when the primary has none that hour
 * @param {object} [extra] other sources (lt-pairs.js): { precip, rh, temp2, hsAlt, wind } record arrays, and
 *   snowScale: true to keep the primary's snow scale reading (SW, archived as newSnow) as `sw`.
 *   wind: when given, the wind fields use it in hours the primary sent none, in place of the fallback.
 */
export function buildPairRows(primary, secondary, fromMs, toMs, fallback = [], extra = {}) {
  const P = byHour(primary), S = byHour(secondary), F = byHour(fallback);
  const WF = extra.wind ? byHour(extra.wind) : F;
  const G = extra.precip ? byHour(extra.precip) : null, R = extra.rh ? byHour(extra.rh) : null;
  const T2 = extra.temp2 ? byHour(extra.temp2) : null, A = extra.hsAlt ? byHour(extra.hsAlt) : null;
  const hsAltFilter = depthFilter();
  const keys = [...new Set([...P.keys(), ...S.keys()])].sort((a, b) => a - b);
  if (!keys.length) return [];
  const start = Math.min(keys[0], fromMs);
  const end = Math.min(toMs, keys[keys.length - 1] + HOUR_MS);
  const rows = [];
  let lastGood = null, lastGoodT = -Infinity;
  let base = null, baseT = -Infinity, recent = [];
  const REF_WINDOW_MS = 6 * HOUR_MS;
  const hs2Filter = depthFilter();
  for (let t = start; t < end; t += HOUR_MS) {
    const p = P.get(t), s = S.get(t), f = F.get(t);
    let usedFb = false, usedWind = false;
    const pick = (field) => {
      const v = num(p?.[field]); if (v != null) return v;
      const w = num(f?.[field]); if (w != null) usedFb = true;
      return w;
    };
    const windPick = (field) => {
      const v = num(p?.[field]); if (v != null) return v;
      const w = num(WF.get(t)?.[field]);
      if (w != null) { if (WF === F) usedFb = true; else usedWind = true; }
      return w;
    };
    const tempAvg = pick("airTempAvg");
    let tHlFromAvg = false;
    const hl = (field) => {
      const v = num(p?.[field]); if (v != null) return v;
      const pa = num(p?.airTempAvg);
      if (pa == null) { const w = num(f?.[field]); if (w != null) { usedFb = true; return w; } }
      if (tempAvg != null) tHlFromAvg = true;
      return tempAvg;
    };
    const hsRaw = num(p?.snowHeight);
    let hs = validHs(hsRaw);
    const ref = t - lastGoodT <= REF_WINDOW_MS ? lastGood : null;
    const dHs1 = hs != null && ref != null ? hs - ref : null;
    if (hs != null && lastGood != null && Math.abs(hs - lastGood) > jumpAllowed(t - lastGoodT)) hs = null;
    const hsFilled = hs != null ? hs : lastGood;
    /* New snow: the 3 h median must rise HN_MIN_CM above the level last counted from. */
    let hnFiltered;
    if (hs == null) hnFiltered = lastGood != null ? 0 : null;
    else {
      recent = recent.filter((x) => t - x.t < HN_MEDIAN_H * HOUR_MS);
      recent.push({ t, v: hs });
      const med = median(recent.map((x) => x.v));
      if (base == null || t - baseT > REF_WINDOW_MS) { hnFiltered = null; base = med; }
      else if (med - base >= HN_MIN_CM) { hnFiltered = med - base; base = med; }
      else { hnFiltered = 0; if (med < base) base = med; }
      baseT = t;
    }
    if (hs != null) { lastGood = hs; lastGoodT = t; }
    const gauge = G || P;
    let h2o1 = gaugeIncrement(gauge.get(t), gauge.get(t - HOUR_MS));
    if (h2o1 != null && (h2o1 < 0 || h2o1 > H2O_1H_MAX)) h2o1 = null;
    const row = {
      t,
      tempAvg, tempLow: hl("airTempMin"), tempHigh: hl("airTempMax"),
      rh: R ? num(R.get(t)?.relativeHumidity) : pick("relativeHumidity"),
      wspd: windPick("windSpeedAvg"), dir: windPick("windDirAvg"),
      mxSpd: windPick("windSpeedGust"), mxDir: windPick("windDirPeak"),
      hsRaw, hs, hsFilled, dHs1: dHs1 == null ? null : r1(dHs1),
      errorHs: hs == null ? ERROR_HS_MARK : 0,
      hnFiltered: hnFiltered == null ? null : r1(hnFiltered),
      hs2: hs2Filter(t, num(s?.snowHeight)),
      tempUp: num(s?.airTempAvg),
      tempLo: num(p?.airTempAvg),
      h2o1: h2o1 == null ? null : r1(h2o1),
      h2oTotal: num(gauge.get(t)?.precipTotal),
      hasData: !!(p || s)
    };
    if (T2) row.tempAvg2 = num(T2.get(t)?.airTempAvg);
    if (A) row.hsAlt = hsAltFilter(t, num(A.get(t)?.snowHeight));
    if (extra.snowScale) { const w = num(p?.newSnow); row.sw = w != null && w >= SW_MIN && w <= SW_MAX ? w : null; }
    /* Mx dir (Ben, 20 Dec 2026): the direction recorded with the maximum gust. No pair station sends a
       gust direction (audit, 20 Dec 2026), so it is then the hour's recorded wind direction, marked mxDirFromAvg. */
    if (row.mxDir == null && row.mxSpd != null && row.dir != null) { row.mxDir = row.dir; row.mxDirFromAvg = true; }
    if (tHlFromAvg) row.tHlFromAvg = true;
    if (usedFb) row.fb = true;
    if (usedWind) row.fbWind = true;
    rows.push(row);
  }
  /* 24 h values, from the rows built above. */
  const at = new Map(rows.map((r, i) => [r.t, i]));
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const j = at.get(r.t - 24 * HOUR_MS);
    const prev = j == null ? null : rows[j];
    r.dHs24 = r.hs != null && prev?.hs != null ? r1(r.hs - prev.hs) : null;
    let hn = 0, hnN = 0, h2o = 0, h2oN = 0;
    for (let k = Math.max(0, i - 23); k <= i; k++) {
      if (rows[k].hnFiltered != null) { hn += rows[k].hnFiltered; hnN++; }
      if (rows[k].h2o1 != null) { h2o += rows[k].h2o1; h2oN++; }
    }
    r.hn24Filtered = hnN ? r1(hn) : null;
    const lh = localHour(r.t);
    r.h2o24 = lh === 6 ? (h2oN ? r1(h2o) : null) : lh === 7 && h2oN ? 0 : null;
  }
  return rows.filter((r) => r.t >= fromMs && r.t < toMs);
}

/* Daily summaries for the historic pages: smoothRows at 24 h on the site clock, tagged with the
   season, with dHs24 as the change in daily mean HS from the day before. */
export function dailySummary(rows) {
  const days = smoothRows(rows, 24);
  let prev = null;
  return days.map((d) => {
    const { hsRaw, hsFilled, dHs1, h2oTotal, ...keep } = d;
    const out = { ...keep, season: seasonOf(d.t), dHs24: d.hs != null && prev?.hs != null && d.t - prev.t === 24 * HOUR_MS ? Math.round((d.hs - prev.hs) * 10) / 10 : null };
    prev = d;
    return out;
  });
}

/* ---- Smoothing by range width (Ben, 19 Dec 2026: wider ranges smooth out the noise, narrower
   ones show more detail). The graphs draw buckets of resolutionFor(span) hours: hourly up to 7 days,
   3 h to a month, 6 h to 4 months, daily to 3 years, weekly beyond. Tables stay at the data's own step. */
export function resolutionFor(spanMs) {
  const d = spanMs / (24 * HOUR_MS);
  return d <= 7 ? 1 : d <= 31 ? 3 : d <= 120 ? 6 : d <= 1100 ? 24 : 168;
}
const MEAN = ["tempAvg", "tempAvg2", "tempUp", "tempLo", "rh", "wspd", "hs", "hs2", "hsAlt", "sw", "hsFilled", "hsRaw", "dHs24"];
const SUM = ["hnFiltered", "h2o1", "dHs1"];
export function smoothRows(rows, stepHours) {
  if (!(stepHours > 1)) return rows;
  const step = stepHours * HOUR_MS;
  const out = [];
  let b = null;
  const flush = () => {
    if (!b) return;
    const r = { t: b.t, res: stepHours };
    for (const k of MEAN) r[k] = b.n[k] ? Math.round((b.s[k] / b.n[k]) * 10) / 10 : null;
    for (const k of SUM) r[k] = b.n[k] ? Math.round(b.s[k] * 10) / 10 : null;
    r.tempLow = b.tempLow; r.tempHigh = b.tempHigh; r.mxSpd = b.mxSpd; r.mxDir = b.mxDir;
    r.hn24Filtered = b.hn24; r.h2o24 = b.h2o24; r.h2oTotal = b.h2oTotal;
    r.dir = b.dn ? Math.round(((Math.atan2(b.u, b.v) * 180) / Math.PI + 360) % 360) : null;
    r.errorHs = b.hours && b.err === b.hours ? ERROR_HS_MARK : 0;
    if (b.fb) r.fb = true;
    if (b.hl) r.tHlFromAvg = true;
    if (r.mxDir != null && b.mxDirFromAvg) r.mxDirFromAvg = true;
    out.push(r);
  };
  for (const x of rows) {
    /* Buckets start on the site clock (UTC-6), so daily buckets are calendar days. */
    const t = Math.floor((x.t + SITE_OFFSET_MS) / step) * step - SITE_OFFSET_MS;
    if (!b || b.t !== t) {
      flush();
      b = { t, s: {}, n: {}, tempLow: null, tempHigh: null, mxSpd: null, mxDir: null, hn24: null, h2o24: null, h2oTotal: null, u: 0, v: 0, dn: 0, err: 0, hours: 0, fb: 0, hl: 0 };
    }
    b.hours++;
    if (x.errorHs) b.err++;
    if (x.fb) b.fb++;
    if (x.tHlFromAvg) b.hl++;
    for (const k of [...MEAN, ...SUM]) if (x[k] != null) { b.s[k] = (b.s[k] || 0) + x[k]; b.n[k] = (b.n[k] || 0) + 1; }
    if (x.tempLow != null) b.tempLow = b.tempLow == null ? x.tempLow : Math.min(b.tempLow, x.tempLow);
    if (x.tempHigh != null) b.tempHigh = b.tempHigh == null ? x.tempHigh : Math.max(b.tempHigh, x.tempHigh);
    if (x.mxSpd != null && (b.mxSpd == null || x.mxSpd > b.mxSpd)) { b.mxSpd = x.mxSpd; b.mxDir = x.mxDir ?? x.dir ?? null; b.mxDirFromAvg = x.mxDir == null || !!x.mxDirFromAvg; }
    /* HN24 filt on a bucket row is the 24 h sum ending at its last hour (rows are oldest first), not the
       largest 24 h sum seen in the bucket (Ben's feedback, 25 Dec 2026). */
    if (x.hn24Filtered != null) b.hn24 = x.hn24Filtered;
    if (x.h2o24) b.h2o24 = (b.h2o24 || 0) + x.h2o24;
    if (x.h2oTotal != null) b.h2oTotal = x.h2oTotal;
    if (x.dir != null) {
      const w = x.wspd != null && x.wspd > 0 ? x.wspd : 1;
      b.u += w * Math.sin((x.dir * Math.PI) / 180); b.v += w * Math.cos((x.dir * Math.PI) / 180); b.dn++;
    }
  }
  flush();
  return out;
}
