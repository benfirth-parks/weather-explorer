/* Long-term tool: summary cards over the season tabs and the data availability strip over every tab
   (audit, 20 Dec 2026). Uses the main page's .kpi card styles. */
import { STATION_NAMES } from "./lt-colours.js";
import { seasonOf, seasonStartMs, HOUR_MS } from "./lt-qc.js";

const DAY_MS = 24 * HOUR_MS;
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const fmt = (v, unit) => (v == null ? "–" : `${Number.isInteger(r1(v)) ? r1(v) : r1(v).toFixed(1)} ${unit}`);
const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

function card(label, value, stats, note) {
  const k = el("div", "kpi");
  k.append(el("div", "kpi-label", label), el("div", "kpi-value", value));
  if (stats?.length) {
    const s = el("div", "kpi-stats");
    for (const [l, v] of stats) { const st = el("div", "kpi-stat"); st.append(el("span", "kpi-stat-label", l), el("span", "kpi-stat-value", v)); s.appendChild(st); }
    k.appendChild(s);
  }
  const n = el("div", "lt-kpi-note", note || "");
  k.appendChild(n);
  return { k, note: n };
}

/* The window's last `hours` rows ending at the last row with data. */
function lastHours(rows, hours) {
  let end = rows.length - 1;
  while (end >= 0 && !rows[end].hasData) end--;
  if (end < 0) return { end: null, win: [] };
  const t = rows[end].t;
  return { end: rows[end], win: rows.slice(0, end + 1).filter((r) => r.t > t - hours * HOUR_MS) };
}
const sum = (rows, k) => { const v = rows.map((r) => r[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
const max = (rows, k) => { const v = rows.map((r) => r[k]).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
const min = (rows, k) => { const v = rows.map((r) => r[k]).filter((x) => x != null); return v.length ? Math.min(...v) : null; };
const mean = (rows, k) => { const v = rows.map((r) => r[k]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const lastVal = (rows, k) => { for (let i = rows.length - 1; i >= 0; i--) if (rows[i][k] != null) return rows[i][k]; return null; };

/* Cards for the end of the selected range; the past-season ranks fill in once the daily history loads. */
export function renderSummary(host, data, pair, getDaily, alive) {
  host.innerHTML = "";
  if (data.resolution !== 1) return;
  const { end, win: d1 } = lastHours(data.rows, 24);
  if (!end) return;
  const d3 = lastHours(data.rows, 72).win;
  const at = window.siteTime.format(end.t, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + " MT";
  const row = el("div", "kpi-row lt-kpi-row");
  const hsNow = lastVal(d1, "hs");
  const tasks = [];
  if (data.rows.some((r) => r.hs != null)) {
    const c = card("Snow depth (HS)", fmt(hsNow, "cm"), [["24 h change", fmt(lastVal(d1, "dHs24"), "cm")], ["As of", at]]);
    row.appendChild(c.k);
    tasks.push((days) => rankNote(c.note, days, end.t, "hs", hsNow, "deepest", "cm"));
    const hn = card("New snow (filtered)", fmt(sum(d1, "hnFiltered"), "cm"), [["24 h", fmt(sum(d1, "hnFiltered"), "cm")], ["72 h", fmt(sum(d3, "hnFiltered"), "cm")]]);
    row.appendChild(hn.k);
  }
  if (data.rows.some((r) => r.h2o1 != null)) {
    row.appendChild(card("Precipitation (H2O)", fmt(sum(d1, "h2o1"), "mm"), [["24 h", fmt(sum(d1, "h2o1"), "mm")], ["72 h", fmt(sum(d3, "h2o1"), "mm")]]).k);
  }
  if (data.rows.some((r) => r.wspd != null)) {
    row.appendChild(card("Wind", fmt(lastVal(d1, "wspd"), "km/h"), [["Max 24 h", fmt(max(d1, "mxSpd"), "km/h")], ["Mean 24 h", fmt(mean(d1, "wspd"), "km/h")]]).k);
  }
  if (data.rows.some((r) => r.tempAvg != null)) {
    const tMean = mean(d1, "tempAvg");
    const c = card("Temperature", fmt(lastVal(d1, "tempAvg"), "°C"), [["24 h low", fmt(min(d1, "tempLow"), "°C")], ["24 h high", fmt(max(d1, "tempHigh"), "°C")]]);
    row.appendChild(c.k);
    tasks.push((days) => rankNote(c.note, days, end.t, "tempAvg", tMean, "warmest", "°C", "24 h mean"));
  }
  host.appendChild(row);
  if (tasks.length) {
    getDaily().then((d) => { if (!alive()) return; tasks.forEach((f) => f(d.rows || [])); }).catch(() => {});
  }
}

/* "3rd deepest of 11 seasons on 19 Dec (median 145 cm)": the value against the same day of every
   past season's daily means. */
function rankNote(noteEl, days, t, key, value, word, unit, what) {
  if (value == null) return;
  const season = seasonOf(t);
  const dayIdx = Math.floor((t - seasonStartMs(season)) / DAY_MS);
  const past = [];
  for (const d of days) {
    if (!d.season || d.season === season || d[key] == null) continue;
    if (Math.floor((d.t - seasonStartMs(d.season)) / DAY_MS) === dayIdx) past.push(d[key]);
  }
  if (past.length < 3) return;
  const rank = past.filter((v) => v > value).length + 1;
  const sorted = [...past].sort((a, b) => a - b);
  const med = sorted.length % 2 ? sorted[sorted.length >> 1] : (sorted[(sorted.length >> 1) - 1] + sorted[sorted.length >> 1]) / 2;
  const date = window.siteTime.format(t, { month: "short", day: "numeric" });
  noteEl.textContent = `${what ? `${what}: ` : ""}${ord(rank)} ${word} of ${past.length + 1} seasons on ${date} · median ${fmt(med, unit)}`;
}

/* Which sensors report in the loaded range, and where values were filled in. */
export function renderAvailability(data, pair) {
  const rows = data.rows;
  const n = rows.length || 1;
  const pct = (f) => Math.round((100 * rows.filter(f).length) / n);
  const items = [
    ["Snow depth", pct((r) => r.hs != null || r.hsRaw != null)],
    ...(pair.hs2 ? [["HS_2", pct((r) => r.hs2 != null)]] : []),
    ["Temperature", pct((r) => r.tempAvg != null)],
    ["Temp high/low", pct((r) => r.tempHigh != null && !r.tHlFromAvg)],
    [pair.rh ? `RH (${STATION_NAMES[pair.rh] || pair.rh})` : "RH", pct((r) => r.rh != null)],
    ["Wind", pct((r) => r.wspd != null)],
    ["Wind direction", pct((r) => r.dir != null)],
    ["Gust direction", pct((r) => r.mxDir != null)],
    [pair.precip ? `Precipitation (${STATION_NAMES[pair.precip] || pair.precip})` : "Precipitation", pct((r) => r.h2o1 != null)],
    ...(pair.temp2 ? [[`Temp ${STATION_NAMES[pair.temp2] || pair.temp2}`, pct((r) => r.tempAvg2 != null)]] : []),
    ...(pair.hsAlt ? [[`HS ${STATION_NAMES[pair.hsAlt] || pair.hsAlt}`, pct((r) => r.hsAlt != null)]] : []),
    ...(pair.snowScale ? [["Snow scale", pct((r) => r.sw != null)]] : [])
  ];
  const box = el("div", "lt-avail");
  box.appendChild(el("span", "lt-avail-label", "Data in this range"));
  for (const [label, p] of items) {
    const c = el("span", "lt-avail-chip " + (p >= 90 ? "good" : p > 0 ? "part" : "none"), `${label} ${p ? p + "%" : "none"}`);
    c.title = p ? `${label}: ${p}% of ${data.resolution === 1 ? "hours" : "days"}` : `${label}: no data in this range`;
    box.appendChild(c);
  }
  const notes = [];
  const hl = pct((r) => r.tHlFromAvg);
  if (hl) notes.push(`Temp high/low use the hourly mean for ${hl}% of ${data.resolution === 1 ? "hours" : "days"} (the station sends no min/max).`);
  const fb = pct((r) => r.fb);
  if (fb && pair.fallback) notes.push(`${pair.wind ? "Temperature comes" : "Temperature or wind come"} from ${STATION_NAMES[pair.fallback] || pair.fallback} for ${fb}% of ${data.resolution === 1 ? "hours" : "days"}, when ${STATION_NAMES[pair.primary] || pair.primary} sent none.`);
  const wfb = pair.wind ? pct((r) => r.fbWind) : 0;
  if (wfb) notes.push(`Wind comes from ${STATION_NAMES[pair.wind] || pair.wind} for ${wfb}% of ${data.resolution === 1 ? "hours" : "days"}, when ${STATION_NAMES[pair.primary] || pair.primary} sent none.`);
  if (notes.length) box.appendChild(el("div", "lt-avail-note", notes.join(" ")));
  return box;
}
