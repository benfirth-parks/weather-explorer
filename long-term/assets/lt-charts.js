/* Long-term tool charts. Chart.js 4 with the site's date adapter (site-time.js puts ticks on the
   site clock). Every y scale sits on the right, as on the main page. */
import { SERIES, AXIS_GOLD, STATION_COLOURS, STATION_NAMES, WIND_REFERENCE } from "./lt-colours.js";
import { WIND_REFERENCES, resolutionFor, smoothRows, seasonStartMs, HOUR_MS } from "./lt-qc.js";
import { renderTable } from "./lt-table.js";

let charts = [];
const FONT = { family: "'Work Sans', sans-serif", size: 11 };
const fmtTime = (ms) => window.siteTime.format(ms, { dateStyle: "medium", timeStyle: "short", hour12: false }) + " MT";

let cleanups = [];
function reset() { charts.forEach((c) => c.destroy()); charts = []; cleanups.forEach((f) => f()); cleanups = []; }
function themeColours() {
  const cs = getComputedStyle(document.documentElement);
  return { text: cs.getPropertyValue("--color-text-muted").trim() || "#5c6a70", grid: cs.getPropertyValue("--color-divider").trim() || "#d5d8da" };
}
function timeUnit(spanMs) {
  const d = spanMs / 86_400_000;
  return d <= 2 ? "hour" : d <= 45 ? "day" : d <= 200 ? "week" : "month";
}
const line = (label, color, data, yAxisID, extra = {}) => ({
  label, data, yAxisID, borderColor: color, backgroundColor: color, borderWidth: 1.8,
  pointRadius: 0, pointHoverRadius: 3, tension: 0, spanGaps: false, ...extra
});
const pts = (rows, key) => rows.map((r) => ({ x: r.t, y: r[key] }));
/* Wind speed points carrying direction arrows (assets/wind-arrows.js, as on the main page): about
   48 arrows across the graph, on every Nth point. */
function windPts(rows, speedKey, dirKey) {
  const every = Math.max(1, Math.ceil(rows.length / 48));
  return rows.map((r, i) => {
    const d = r[dirKey];
    return { x: r.t, y: r[speedKey], dir: d != null && d >= 0 && d <= 360 ? d : null, arrow: i % every === 0 };
  });
}
const S = (key, rows, axis, extra) => line(SERIES[key].label, SERIES[key].color, pts(rows, key), axis, extra);

/* Builds the tab's panels in the main page's markup (.panel, .panel-header, .chart-box, .legend-row).
   parts: [{ kind: "chart"|"rose-pair"|"table", title, sub, short, titles }]; the first part takes the
   tab's title and subtitle. */
function layout(host, title, sub, parts) {
  host.innerHTML = "";
  const out = [];
  parts.forEach((p, i) => {
    const panel = document.createElement("div");
    panel.className = "panel";
    const t = i === 0 ? title : p.title, st = i === 0 ? sub : p.sub;
    if (t) {
      const head = document.createElement("div"); head.className = "panel-header";
      const wrap = document.createElement("div");
      const h = document.createElement("div"); h.className = "panel-title"; h.textContent = t; wrap.appendChild(h);
      if (st) { const s2 = document.createElement("div"); s2.className = "panel-title-sub"; s2.textContent = st; wrap.appendChild(s2); }
      head.appendChild(wrap); panel.appendChild(head);
    }
    const slot = {};
    if (p.kind === "chart") {
      const box = document.createElement("div"); box.className = "chart-box" + (p.short ? " lt-short" : "");
      slot.canvas = document.createElement("canvas"); box.appendChild(slot.canvas);
      slot.legend = document.createElement("div"); slot.legend.className = "legend-row";
      panel.append(box, slot.legend);
    } else if (p.kind === "rose-pair") {
      const grid = document.createElement("div"); grid.className = "lt-rose-grid";
      slot.canvases = [0, 1].map((k) => {
        const cell = document.createElement("div");
        const h = document.createElement("div"); h.className = "panel-title-sub"; h.style.textAlign = "center"; h.textContent = p.titles[k];
        const box = document.createElement("div"); box.className = "chart-box";
        const cv = document.createElement("canvas"); box.appendChild(cv); cell.append(h, box); grid.appendChild(cell);
        return cv;
      });
      panel.appendChild(grid);
    } else if (p.kind === "table") {
      slot.host = document.createElement("div"); panel.appendChild(slot.host);
    }
    host.appendChild(panel);
    out.push(slot);
  });
  return out;
}

/* Rows the graphs draw: smoothed to the range's resolution (never finer than the data's own step). */
function graphRows(data) {
  const span = (data.to ?? data.rows[data.rows.length - 1].t) - (data.from ?? data.rows[0].t);
  const res = Math.max(data.resolution || 1, resolutionFor(span));
  return { rows: res > (data.resolution || 1) ? smoothRows(data.rows, res) : data.rows, res };
}
const resText = (res) => (res === 1 ? "hourly" : res === 24 ? "daily means" : res === 168 ? "weekly means" : `${res}-hour means`);
const HINT = "Drag across the graph to zoom into a time segment; double-click to go back.";

/* Drag across a time graph to pick a segment (ctx.onSelect); double-click steps back. */
function enableSelect(chart, box, ctx) {
  if (!ctx?.onSelect) return;
  const sel = document.createElement("div");
  sel.className = "lt-select-box"; sel.hidden = true; box.appendChild(sel);
  chart.canvas.classList.add("lt-zoomable");
  let x0 = null;
  const xAt = (e) => e.clientX - box.getBoundingClientRect().left;
  const area = () => chart.chartArea;
  const clamp = (x) => Math.max(area().left, Math.min(area().right, x));
  chart.canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const x = xAt(e);
    if (x < area().left || x > area().right) return;
    x0 = x; sel.hidden = false; sel.style.left = x + "px"; sel.style.width = "0px";
    chart.canvas.setPointerCapture(e.pointerId);
  });
  chart.canvas.addEventListener("pointermove", (e) => {
    if (x0 == null) return;
    const x = clamp(xAt(e));
    sel.style.left = Math.min(x0, x) + "px"; sel.style.width = Math.abs(x - x0) + "px";
  });
  chart.canvas.addEventListener("pointerup", (e) => {
    if (x0 == null) return;
    const x = clamp(xAt(e)), a = Math.min(x0, x), b = Math.max(x0, x);
    x0 = null; sel.hidden = true;
    if (b - a < 6) return;
    const sx = chart.scales.x;
    ctx.onSelect(sx.getValueForPixel(a), sx.getValueForPixel(b));
  });
  chart.canvas.addEventListener("dblclick", () => ctx.onBack?.());
}

function drawLegend(el, c, key, defaultHidden) {
  el.innerHTML = "";
  const entries = c.data.datasets.map((ds) => {
    const s = document.createElement("span");
    s.className = "legend-item";
    const dot = document.createElement("span");
    dot.className = "legend-dot"; dot.style.background = ds.borderColor;
    s.append(dot, document.createTextNode(ds.label));
    el.appendChild(s);
    return s;
  });
  window.bindLegendToggles(c, entries, c.data.datasets.map((d) => d.label), key, defaultHidden);
}

function timeChart(slot, rows, datasets, scales, legendKey, defaultHidden, ctx, bounds) {
  const c = themeColours();
  const span = (bounds?.to ?? rows[rows.length - 1]?.t ?? 0) - (bounds?.from ?? rows[0]?.t ?? 0);
  const axis = (title, color, extra = {}) => ({
    position: "right", display: "auto", title: { display: true, text: title, color, font: FONT },
    ticks: { color, font: FONT }, grid: { color: c.grid }, ...extra
  });
  const built = {};
  for (const [id, s] of Object.entries(scales)) {
    built[id] = s.hidden ? { display: false, ...s.opts } : axis(s.title, s.gold ? AXIS_GOLD : c.text, { ...(s.secondary ? { grid: { drawOnChartArea: false } } : {}), ...s.opts });
    if (s.step) built[id].ticks.stepSize = s.step;
  }
  const chart = new Chart(slot.canvas, {
    type: "line",
    data: { datasets },
    plugins: window.WindArrows ? [window.WindArrows.plugin] : [],
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, normalized: true,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item) => item.raw && item.raw.y != null && !item.dataset.noTooltip,
          callbacks: { title: (items) => (items.length ? fmtTime(items[0].parsed.x) : "") }
        }
      },
      scales: {
        x: { type: "time", min: bounds?.from ?? rows[0]?.t, max: bounds?.to ?? rows[rows.length - 1]?.t, time: { unit: timeUnit(span) }, ticks: { color: c.text, font: FONT }, grid: { color: c.grid } },
        ...built
      }
    }
  });
  charts.push(chart);
  drawLegend(slot.legend, chart, legendKey, defaultHidden);
  enableSelect(chart, slot.canvas.parentElement, ctx);
  return chart;
}

function pairNames(pair, rows) {
  const hsName = STATION_NAMES[pair.primary] || pair.primary;
  /* HS_2 is drawn only when the window has some: the upper stations send no depth to the archive today. */
  const hasHs2 = !!pair.hs2 && rows.some((r) => r.hs2 != null);
  return { hsName, hasHs2, hs2Name: hasHs2 ? STATION_NAMES[pair.hs2] || pair.hs2 : null };
}
const hsSets = (rows, pair, n) => [
  line(`HS ${n.hsName} (cm)`, STATION_COLOURS[pair.primary] || "#3daaa0", pts(rows, "hs"), "ySnow", { borderWidth: 2.6 }),
  ...(n.hasHs2 ? [line(`HS_2 ${n.hs2Name} (cm)`, STATION_COLOURS[pair.hs2] || "#d19100", pts(rows, "hs2"), "ySnow", { borderWidth: 2.2 })] : [])
];
const h2o24Set = (rows) => line(SERIES.h2o24.label, SERIES.h2o24.color, rows.map((r) => ({ x: r.t, y: r.h2o24 || null })), "yOther", { showLine: false, pointRadius: 4, pointStyle: "rectRot" });
const errorSet = (rows) => line(SERIES.errorHs.label, SERIES.errorHs.color, rows.map((r) => ({ x: r.t, y: r.errorHs ? 1 : null })), "yFlag", { showLine: false, pointRadius: 2, pointStyle: "rect", noTooltip: true });
const SNOW_SCALES = {
  ySnow: { title: "cm" },
  yOther: { title: "°C · km/h · mm", gold: true, secondary: true },
  yFlag: { hidden: true, opts: { min: 0, max: 1.04 } }
};

/* Power BI "Season TimeGraph" (and the graph on "TimeGraph DataTable"): snow on the cm axis;
   temperature, wind and water on the secondary axis, gold as in the report. HS error hours are
   marked along the top. */
function seasonDatasets(rows, pair, n) {
  return [
    ...hsSets(rows, pair, n),
    S("dHs24", rows, "ySnow"),
    S("hnFiltered", rows, "ySnow"),
    S("hn24Filtered", rows, "ySnow", { borderDash: [5, 3] }),
    S("tempHigh", rows, "yOther"),
    S("tempLow", rows, "yOther"),
    line(SERIES.wspd.label, SERIES.wspd.color, windPts(rows, "wspd", "dir"), "yOther"),
    line(SERIES.mxSpd.label, SERIES.mxSpd.color, windPts(rows, "mxSpd", "mxDir"), "yOther"),
    S("h2o1", rows, "yOther"),
    h2o24Set(rows),
    errorSet(rows)
  ];
}
const seasonSub = (n, res) => `Temperatures, wind, HS and 24 h change, H2O 1 h and 24 h totals, filtered new snow · ${resText(res)} · HS from ${n.hsName}${n.hs2Name ? `, HS_2 from ${n.hs2Name}` : ""}. ${HINT}`;
const bounds = (data) => ({ from: data.from, to: data.to });

export function renderSeasonTimeGraph(host, data, pair, ctx = {}) {
  reset();
  const { rows, res } = graphRows(data), n = pairNames(pair, data.rows);
  const [g] = layout(host, `${ctx.title || "Season Time Graph"} · ${data.name}`, seasonSub(n, res), [{ kind: "chart" }]);
  timeChart(g, rows, seasonDatasets(rows, pair, n), SNOW_SCALES, "lt-season-timegraph", [SERIES.hn24Filtered.label], ctx, bounds(data));
}

/* Power BI "TimeGraph DataTable": the same graph, shorter, over the hourly table. */
const MAIN_COLUMNS = [
  "tempLow", "tempHigh", "tempAvg", "rh", "wspd", "dir", "mxSpd", "mxDir",
  "hs", "hsRaw", "hs2", "dHs24", "hnFiltered", "hn24Filtered", "h2o1", "h2o24", "h2oTotal"
];
export function renderSeasonDataTable(host, data, pair, ctx = {}) {
  reset();
  const { rows, res } = graphRows(data), n = pairNames(pair, data.rows);
  const [g, t] = layout(host, `${ctx.title || "Time Graph and Data Table"} · ${data.name}`, seasonSub(n, res), [{ kind: "chart", short: true }, { kind: "table" }]);
  timeChart(g, rows, seasonDatasets(rows, pair, n), SNOW_SCALES, "lt-season-timegraph", [SERIES.hn24Filtered.label], ctx, bounds(data));
  renderTable(t.host, data.rows, MAIN_COLUMNS.filter((k) => k !== "hs2" || n.hasHs2), data.resolution);
}

/* Power BI "Precipitation Focus": snow and water. */
export function renderPrecipFocus(host, data, pair, ctx = {}) {
  reset();
  const { rows, res } = graphRows(data), n = pairNames(pair, data.rows);
  const [g, t] = layout(host, `Precipitation Focus · ${data.name}`,
    `HS, 1 h and 24 h change, filtered new snow, H2O 1 h and 24 h · ${resText(res)} · HS from ${n.hsName}. ${HINT}`,
    [{ kind: "chart", short: true }, { kind: "table" }]);
  const datasets = [
    ...hsSets(rows, pair, n),
    S("dHs24", rows, "ySnow"),
    S("hnFiltered", rows, "ySnow"),
    S("hn24Filtered", rows, "ySnow", { borderDash: [5, 3] }),
    S("tempAvg", rows, "yOther"),
    S("tempLow", rows, "yOther"),
    S("h2o1", rows, "yOther"),
    h2o24Set(rows),
    errorSet(rows)
  ];
  timeChart(g, rows, datasets, SNOW_SCALES, "lt-precip-focus", [SERIES.tempLow.label], ctx, bounds(data));
  renderTable(t.host, data.rows, ["tempAvg", "tempLow", "hs", "hsRaw", "dHs1", "dHs24", ...(n.hasHs2 ? ["hs2"] : []), "hnFiltered", "hn24Filtered", "h2o1", "h2o24", "h2oTotal"].filter((k) => data.resolution === 1 || !["hsRaw", "dHs1", "h2oTotal"].includes(k)), data.resolution);
}

/* ---- Wind Rose ----
   The main page's wind rose (assets/wind-rose.js, Ben 19 Dec 2026): spokes for the direction the wind
   comes from, stacked by CAA OGRS speed class. One rose for the average wind, one for the maximum
   (gust) with its own direction, as the Power BI page had two. */
export function renderWindRose(host, data, pair, ctx = {}) {
  reset();
  const hourly = data.rows;
  const { rows, res } = graphRows(data);
  const [r, g, t] = layout(host, `Wind Rose · ${data.name}`,
    `${data.resolution === 1 ? "Hours" : "Days"} of wind from each direction, stacked by CAA OGRS wind speed class (km/h) · graph ${resText(res)}. ${HINT}`,
    [{ kind: "rose-pair", titles: ["Average wind", "Maximum wind (gust)"] },
     { kind: "chart", short: true, title: "Wind speed and direction", sub: "Average and maximum wind with 25, 40 and 60 km/h reference lines; arrows point the way the wind blows toward" }, { kind: "table" }]);
  const c = themeColours();
  cleanups.push(window.WindRose.render(r.canvases[0], window.WindRose.count(hourly, "dir", "wspd"), c));
  cleanups.push(window.WindRose.render(r.canvases[1], window.WindRose.count(hourly, "mxDir", "mxSpd"), c));
  const refs = WIND_REFERENCES.map((v) => line(`${v} km/h reference`, WIND_REFERENCE, rows.map((x) => ({ x: x.t, y: v })), "ySpeed", { borderWidth: 1, borderDash: [6, 4], noTooltip: true }));
  const datasets = [
    line(SERIES.wspd.label, SERIES.wspd.color, windPts(rows, "wspd", "dir"), "ySpeed", { borderWidth: 2 }),
    line(SERIES.mxSpd.label, SERIES.mxSpd.color, windPts(rows, "mxSpd", "mxDir"), "ySpeed", { borderWidth: 2 }),
    ...refs,
    line("Avg direction (°)", SERIES.wspd.color, pts(rows, "dir"), "yDir", { showLine: false, pointRadius: 1.6 }),
    line("Max direction (°)", SERIES.mxSpd.color, pts(rows, "mxDir"), "yDir", { showLine: false, pointRadius: 1.6 })
  ];
  timeChart(g, rows, datasets, {
    ySpeed: { title: "km/h", gold: true, opts: { beginAtZero: true } },
    yDir: { title: "direction °", secondary: true, step: 90, opts: { min: 0, max: 360 } }
  }, "lt-wind-rose", ["Avg direction (°)", "Max direction (°)"], ctx, bounds(data));
  renderTable(t.host, hourly, ["wspd", "dir", "mxSpd", "mxDir"], data.resolution);
}

/* ---- Historic tabs ---- */

/* Power BI "Hx HS": snow height over every season. */
export function renderHxHs(host, data, pair, ctx = {}) {
  reset();
  const { rows, res } = graphRows(data), n = pairNames(pair, data.rows);
  const [g] = layout(host, `Historic Snow Height · ${data.name}`,
    `HS from ${n.hsName}${n.hs2Name ? ` and HS_2 from ${n.hs2Name}` : ""} · ${resText(res)}. ${HINT}`, [{ kind: "chart" }]);
  timeChart(g, rows, hsSets(rows, pair, n), { ySnow: { title: "cm", opts: { beginAtZero: true } } }, "lt-hx-hs", [], ctx, bounds(data));
}

/* Season stacks (Power BI "Hx HS stack", "Hx Temp stack"): one line per season on a 1 July to
   30 June axis, the current season drawn thickest. */
const MONTH_TICKS = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"];
function seasonColour(i, n) {
  const hue = 210 - (i / Math.max(1, n - 1)) * 200; // older seasons blue, newer ones warm
  return `hsl(${hue}, 62%, 46%)`;
}
function stackChart(host, data, key, title, sub, unit, legendKey, opts = {}) {
  reset();
  const bySeason = new Map();
  for (const r of data.rows) {
    if (r[key] == null || !r.season) continue;
    if (!bySeason.has(r.season)) bySeason.set(r.season, []);
    const day = Math.round((r.t - seasonStartMs(r.season)) / (24 * HOUR_MS));
    bySeason.get(r.season).push({ x: day, y: r[key] });
  }
  const seasons = [...bySeason.keys()].sort();
  const current = seasons[seasons.length - 1];
  const [g] = layout(host, title, sub, [{ kind: "chart" }]);
  const c = themeColours();
  const datasets = seasons.map((s, i) => line(s, s === current ? "#1a2226" : seasonColour(i, seasons.length), opts.smooth ? movingMean(bySeason.get(s), opts.smooth) : bySeason.get(s), "y",
    { borderWidth: s === current ? 3 : 1.6 }));
  const monthStart = MONTH_TICKS.map((_, m) => Math.round((Date.UTC(2001, 6 + m, 1) - Date.UTC(2001, 6, 1)) / 86_400_000));
  const chart = new Chart(g.canvas, {
    type: "line", data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, normalized: true,
      interaction: { mode: "nearest", axis: "x", intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        title: (items) => items.length ? dayLabel(items[0].parsed.x) : "",
        label: (i) => `${i.dataset.label}: ${i.parsed.y} ${unit}`
      } } },
      scales: {
        x: { type: "linear", min: 0, max: 365, afterBuildTicks: (ax) => { ax.ticks = monthStart.map((v) => ({ value: v })); },
          ticks: { color: c.text, font: FONT, callback: (v) => MONTH_TICKS[monthStart.indexOf(v)] ?? "" }, grid: { color: c.grid } },
        y: { position: "right", title: { display: true, text: unit, color: c.text, font: FONT }, ticks: { color: c.text, font: FONT }, grid: { color: c.grid }, ...(opts.y || {}) }
      }
    }
  });
  charts.push(chart);
  drawLegend(g.legend, chart, legendKey, []);
}
const dayLabel = (day) => new Date(Date.UTC(2001, 6, 1) + day * 86_400_000).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
function movingMean(points, n) {
  return points.map((p, i) => {
    const w = points.slice(Math.max(0, i - n + 1), i + 1).filter((q) => p.x - q.x < n);
    return { x: p.x, y: Math.round((w.reduce((a, q) => a + q.y, 0) / w.length) * 10) / 10 };
  });
}
export function renderHsStack(host, data) {
  stackChart(host, data, "hs", `Average Daily Snow Height by Season · ${data.name}`,
    "Daily mean HS, one line per season (1 July to 30 June); the current season is the thick dark line. Click a season in the legend to hide it.",
    "cm", "lt-hs-stack", { y: { beginAtZero: true } });
}
export function renderTempStack(host, data) {
  stackChart(host, data, "tempAvg", `Average Daily Temperature by Season · ${data.name}`,
    "Daily mean air temperature, 7-day running mean, one line per season (1 July to 30 June); the current season is the thick dark line. Click a season in the legend to hide it.",
    "°C", "lt-temp-stack", { smooth: 7 });
}
