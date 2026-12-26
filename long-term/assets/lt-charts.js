/* Long-term tool charts. Chart.js 4 with the site's date adapter (site-time.js puts ticks on the
   site clock). Every y scale sits on the right, as on the main page.

   Time graphs come in two views (audit, 20 Dec 2026): "panels" (default) splits the series into
   snow, temperature and RH, wind, and precipitation graphs on one shared time axis, with the hover
   synced across them; "pbi" is the Power BI combined graph, with its fixed axes and line styles. */
import { SERIES, SNOW_AXIS, STATION_COLOURS, STATION_NAMES, WIND_REFERENCE, SEASON_PALETTE } from "./lt-colours.js";
import { WIND_REFERENCES, resolutionFor, smoothRows, seasonStartMs, seasonOf, HOUR_MS } from "./lt-qc.js";
import { renderTable } from "./lt-table.js";

let charts = [];
const FONT = { family: "'Work Sans', sans-serif", size: 11 };
const fmtTime = (ms) => window.siteTime.format(ms, { dateStyle: "medium", timeStyle: "short", hour12: false }) + " MT";

let cleanups = [];
function reset() { charts.forEach((c) => c.destroy()); charts = []; cleanups.forEach((f) => f()); cleanups = []; }
function themeColours() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n, d) => cs.getPropertyValue(n).trim() || d;
  return { text: v("--color-text-muted", "#5c6a70"), grid: v("--color-divider", "#d5d8da"), strong: v("--color-text", "#1a2226"),
    surface: v("--color-surface", "#f8f9f9"), faint: v("--color-text-faint", "#8b9aa1") };
}
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
};
const shade = (pair) => (isDark() ? pair.dark : pair.light);
/* Axis accents: "snow" for the HS (cm) axis, "wind" for the km/h axis that carries the wind class lines. */
const ACCENTS = { snow: SNOW_AXIS, wind: WIND_REFERENCE };
/* One tick per hour up to 31 days (Chart.js refuses far more hourly ticks than that); longer spans use coarser units. */
function timeUnit(spanMs) {
  const d = spanMs / 86_400_000;
  return d <= 31 ? "hour" : d <= 45 ? "day" : d <= 200 ? "week" : "month";
}
const line = (label, color, data, yAxisID, extra = {}) => ({
  label, data, yAxisID, borderColor: color, backgroundColor: color, borderWidth: 1.8,
  pointRadius: 0, pointHoverRadius: 3, tension: 0, spanGaps: false, ...extra
});
const pts = (rows, key) => rows.map((r) => ({ x: r.t, y: r[key] ?? null }));
const alpha = (hex, a) => hex + Math.round(a * 255).toString(16).padStart(2, "0");
/* Wind speed points carrying direction arrows (assets/wind-arrows.js, as on the main page): about
   48 arrows across the graph, on every Nth point. */
function windPts(rows, speedKey, dirKey) {
  const every = Math.max(1, Math.ceil(rows.length / 48));
  return rows.map((r, i) => {
    const d = r[dirKey];
    return { x: r.t, y: r[speedKey] ?? null, dir: d != null && d >= 0 && d <= 360 ? d : null, arrow: i % every === 0 };
  });
}
const S = (key, rows, axis, extra) => line(SERIES[key].label, SERIES[key].color, pts(rows, key), axis, extra);
const hasAny = (rows, key) => rows.some((r) => r[key] != null);

/* ---- Panels: the main page's markup (.panel, .panel-header, .chart-box, .legend-row) ---- */
function panelHeader(panel, title, sub, canvasForPng) {
  const head = document.createElement("div"); head.className = "panel-header";
  const wrap = document.createElement("div");
  if (title) { const h = document.createElement("div"); h.className = "panel-title"; h.textContent = title; wrap.appendChild(h); }
  if (sub) { const s2 = document.createElement("div"); s2.className = "panel-title-sub"; s2.textContent = sub; wrap.appendChild(s2); }
  head.appendChild(wrap);
  if (canvasForPng) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn btn-ghost lt-png"; b.textContent = "PNG"; b.title = "Download this graph as a picture";
    b.addEventListener("click", () => downloadPng(canvasForPng(), title || "graph"));
    head.appendChild(b);
  }
  panel.appendChild(head);
}
/* parts: [{ kind: "header"|"chart"|"rose-pair"|"table"|"note", title, sub, size, titles, text }]; the first
   part takes the tab's title and subtitle. append: add below what the host already shows. */
function layout(host, title, sub, parts, append = false) {
  if (!append) host.innerHTML = "";
  const out = [];
  parts.forEach((p, i) => {
    const panel = document.createElement("div");
    panel.className = "panel";
    const t = i === 0 ? title : p.title, st = i === 0 ? sub : p.sub;
    const slot = { panel };
    if (p.kind === "chart") {
      slot.canvas = document.createElement("canvas");
      if (t || st) panelHeader(panel, t, st, () => slot.canvas);
      const box = document.createElement("div"); box.className = "chart-box" + (p.size ? ` lt-${p.size}` : "");
      box.appendChild(slot.canvas);
      slot.legend = document.createElement("div"); slot.legend.className = "legend-row";
      panel.append(box, slot.legend);
    } else if (p.kind === "rose-pair") {
      if (t || st) panelHeader(panel, t, st);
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
      if (t || st) panelHeader(panel, t, st);
      slot.host = document.createElement("div"); panel.appendChild(slot.host);
    } else if (p.kind === "header") {
      panel.classList.add("lt-head-panel");
      panelHeader(panel, t, st);
    } else if (p.kind === "note") {
      if (t || st) panelHeader(panel, t, st);
      const n = document.createElement("div"); n.className = "lt-status"; n.textContent = p.text; panel.appendChild(n);
    }
    host.appendChild(panel);
    out.push(slot);
  });
  return out;
}

function downloadPng(canvas, name) {
  const c = themeColours();
  const out = document.createElement("canvas");
  out.width = canvas.width; out.height = canvas.height;
  const g = out.getContext("2d");
  g.fillStyle = c.surface; g.fillRect(0, 0, out.width, out.height);
  g.drawImage(canvas, 0, 0);
  const a = document.createElement("a");
  a.href = out.toDataURL("image/png");
  a.download = `${name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "graph"}.png`;
  a.click();
}

/* Rows the graphs draw: smoothed to the range's resolution (never finer than the data's own step). */
function graphRows(data) {
  const span = (data.to ?? data.rows[data.rows.length - 1].t) - (data.from ?? data.rows[0].t);
  const res = Math.max(data.resolution || 1, resolutionFor(span));
  return { rows: res > (data.resolution || 1) ? smoothRows(data.rows, res) : data.rows, res };
}
const resText = (res) => (res === 1 ? "hourly" : res === 24 ? "daily means" : res === 168 ? "weekly means" : `${res}-hour means`);
const HINT = "Drag across a graph to zoom into a time segment; double-click to go back.";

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

/* Legend key (Ben, 20 Dec 2026): a sample of the line as drawn, solid, dashed or dotted, at its own
   width, instead of a coloured dot. Filled areas show a block, marker-only series their marker. */
function legendSample(ds) {
  const w = 28, h = 12, dpr = window.devicePixelRatio || 1;
  const cv = document.createElement("canvas");
  cv.className = "lt-legend-line"; cv.width = w * dpr; cv.height = h * dpr;
  cv.style.width = w + "px"; cv.style.height = h + "px";
  cv.setAttribute("aria-hidden", "true");
  const g = cv.getContext("2d");
  g.scale(dpr, dpr);
  const solid = ds.legendColor || ds.borderColor;
  const lineShown = ds.showLine !== false && ds.borderWidth > 0;
  const markerShown = ds.showLine === false || (ds.pointRadius > 0 && ds.pointStyle);
  if (!lineShown && !markerShown) { // a filled area, or a band that only carries the legend
    g.fillStyle = ds.fill && typeof ds.backgroundColor === "string" ? ds.backgroundColor : solid;
    g.fillRect(1, 2, w - 2, h - 4);
    return cv;
  }
  if (ds.fill && typeof ds.backgroundColor === "string") { g.fillStyle = ds.backgroundColor; g.fillRect(1, h / 2, w - 2, h / 2 - 1); }
  if (lineShown) {
    g.strokeStyle = solid;
    g.lineWidth = Math.max(1.2, Math.min(3.6, ds.borderWidth + 0.4));
    g.setLineDash(ds.borderDash || []);
    g.lineCap = "butt";
    g.beginPath(); g.moveTo(1, h / 2); g.lineTo(w - 1, h / 2); g.stroke();
  }
  if (markerShown) {
    g.setLineDash([]); g.fillStyle = solid;
    const r = Math.max(2, ds.pointRadius || 2);
    if (ds.pointStyle === "rectRot") { g.save(); g.translate(w / 2, h / 2); g.rotate(Math.PI / 4); g.fillRect(-r, -r, 2 * r, 2 * r); g.restore(); }
    else g.fillRect(w / 2 - r, h / 2 - r, 2 * r, 2 * r);
  }
  return cv;
}

/* Legend under a graph. Series with no data in the range are greyed and hidden (audit, 20 Dec 2026). */
function drawLegend(el, c, key, defaultHidden) {
  el.innerHTML = "";
  const entries = [], names = [];
  const empty = new Set();
  c.data.datasets.forEach((ds, i) => {
    if (ds.noLegend) return;
    const s = document.createElement("span");
    s.className = "legend-item";
    s.append(legendSample(ds), document.createTextNode(ds.label));
    const none = !ds.alwaysOn && !ds.data.some((p) => p && p.y != null);
    if (none) { s.classList.add("lt-legend-empty"); s.title = "No data in this range"; empty.add(i); c.setDatasetVisibility(i, false); }
    el.appendChild(s);
    if (!none) { entries.push({ s, i }); names.push(ds.label); }
  });
  if (!entries.length) { c.update("none"); return; }
  /* bindLegendToggles expects entries[i] to match dataset i, so bind through a proxy chart view. */
  const view = {
    data: { datasets: entries.map(({ i }) => c.data.datasets[i]) },
    isDatasetVisible: (k) => c.isDatasetVisible(entries[k].i),
    setDatasetVisibility: (k, v) => c.setDatasetVisibility(entries[k].i, v),
    update: (m) => c.update(m)
  };
  window.bindLegendToggles(view, entries.map((e) => e.s), names, key, defaultHidden);
}

/* Hover synced across the panels of one tab: the same time is highlighted on every graph. */
function syncGroup() {
  const members = [];
  let busy = false;
  const nearest = (chart, x) => {
    const ds = chart.data.datasets[0]?.data || [];
    let lo = 0, hi = ds.length - 1;
    if (hi < 0) return -1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ds[m].x < x) lo = m + 1; else hi = m; }
    if (lo > 0 && Math.abs(ds[lo - 1].x - x) < Math.abs(ds[lo].x - x)) lo--;
    return lo;
  };
  const show = (src, x) => {
    if (busy) return;
    busy = true;
    for (const c of members) {
      if (c === src) continue;
      if (x == null) { c.setActiveElements([]); c.tooltip.setActiveElements([], { x: 0, y: 0 }); c.update("none"); continue; }
      const i = nearest(c, x);
      const els = c.data.datasets.map((d, di) => ({ datasetIndex: di, index: i }))
        .filter((e) => c.isDatasetVisible(e.datasetIndex) && c.data.datasets[e.datasetIndex].data[i]?.y != null && !c.data.datasets[e.datasetIndex].noTooltip);
      const px = c.scales.x.getPixelForValue(x);
      c.setActiveElements(els);
      c.tooltip.setActiveElements(els, { x: px, y: c.chartArea.top + 10 });
      c.update("none");
    }
    busy = false;
  };
  return {
    plugin: {
      id: "ltSync",
      afterEvent(chart, args) {
        const e = args.event;
        if (e.type === "mouseout") show(chart, null);
        else if (e.type === "mousemove" && chart.chartArea && e.x >= chart.chartArea.left && e.x <= chart.chartArea.right) show(chart, chart.scales.x.getValueForPixel(e.x));
      }
    },
    add: (c) => members.push(c)
  };
}

/* A time graph. scales: { id: { title, accent, secondary, hidden, step, opts } }. */
function timeChart(slot, rows, datasets, scales, legendKey, defaultHidden, ctx, bounds, sync) {
  const c = themeColours();
  const span = (bounds?.to ?? rows[rows.length - 1]?.t ?? 0) - (bounds?.from ?? rows[0]?.t ?? 0);
  const unit = timeUnit(span);
  const axis = (title, color, extra = {}) => ({
    position: "right", display: "auto", title: { display: true, text: title, color, font: FONT },
    ticks: { color, font: FONT }, grid: { color: c.grid }, ...extra
  });
  const built = {};
  for (const [id, s] of Object.entries(scales)) {
    built[id] = s.hidden ? { display: false, ...s.opts } : axis(s.title, s.accent ? shade(ACCENTS[s.accent]) : c.text, { ...(s.secondary ? { grid: { drawOnChartArea: false } } : {}), ...s.opts });
    if (s.step) built[id].ticks.stepSize = s.step;
  }
  const chart = new Chart(slot.canvas, {
    type: "line",
    data: { datasets },
    plugins: [...(window.WindArrows ? [window.WindArrows.plugin] : []), ...(sync ? [sync.plugin] : [])],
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
        x: { type: "time", min: bounds?.from ?? rows[0]?.t, max: bounds?.to ?? rows[rows.length - 1]?.t, time: { unit }, ticks: { color: c.text, font: FONT, ...(unit === "hour" ? { autoSkip: false } : {}) }, grid: { color: c.grid } },
        ...built
      }
    }
  });
  charts.push(chart);
  sync?.add(chart);
  drawLegend(slot.legend, chart, legendKey, defaultHidden);
  enableSelect(chart, slot.canvas.parentElement, ctx);
  return chart;
}

/* What the pair has in this window. */
function pairNames(pair, rows) {
  const hsName = STATION_NAMES[pair.primary] || pair.primary;
  const hasHs = rows.some((r) => r.hs != null || r.hsRaw != null);
  /* HS_2 is drawn only when the window has some: the upper stations send no depth to the archive today. */
  const hasHs2 = !!pair.hs2 && rows.some((r) => r.hs2 != null);
  /* Only a sent gust direction counts; mxDir filled from the hour's direction is the same as "dir". */
  const gustDir = rows.some((r) => r.mxDir != null && !r.mxDirFromAvg) ? "mxDir" : "dir";
  return { hsName, hasHs, hasHs2, hs2Name: hasHs2 ? STATION_NAMES[pair.hs2] || pair.hs2 : null, gustDir, hasRain: hasAny(rows, "h2o1"), hasRh: hasAny(rows, "rh"),
    rainName: STATION_NAMES[pair.precip || pair.primary] || pair.precip || pair.primary,
    rhName: pair.rh ? STATION_NAMES[pair.rh] || pair.rh : null,
    windName: pair.wind ? STATION_NAMES[pair.wind] || pair.wind : null,
    hasTemp2: !!pair.temp2 && hasAny(rows, "tempAvg2"), hasTempUp: !!pair.hs2 && hasAny(rows, "tempUp"), hasHsAlt: !!pair.hsAlt && hasAny(rows, "hsAlt"), hasSw: !!pair.snowScale && hasAny(rows, "sw") };
}
const rhSet = (rows, n, axis, extra = {}) => !n.hasRh ? [] : [line(n.rhName ? `RH ${n.rhName} (%)` : SERIES.rh.label, SERIES.rh.color, pts(rows, "rh"), axis, { borderWidth: 1.2, ...extra })];
const noHsText = (n) => `${n.hsName} sends no snow depth, so there is no HS for this pair.`;

/* ---- Series sets ---- */
const hsSets = (rows, pair, n, area) => !n.hasHs ? [] : [
  line(`HS ${n.hsName} (cm)`, STATION_COLOURS[pair.primary] || "#3daaa0", pts(rows, "hs"), "ySnow",
    { borderWidth: 2.6, ...(area ? { fill: "origin", backgroundColor: alpha(STATION_COLOURS[pair.primary] || "#3daaa0", 0.12) } : {}) }),
  ...(n.hasHs2 ? [line(`HS_2 ${n.hs2Name} (cm)`, STATION_COLOURS[pair.hs2] || "#d19100", pts(rows, "hs2"), "ySnow", { borderWidth: 2.2 })] : [])
];
/* ΔHS 24 h as a filled area with no outline, as in the report. */
const dHs24Set = (rows) => line(SERIES.dHs24.label, SERIES.dHs24.color, pts(rows, "dHs24"), "ySnow",
  { borderWidth: 0, fill: "origin", backgroundColor: alpha(SERIES.dHs24.color, 0.7), legendColor: SERIES.dHs24.color });
const snowSets = (rows, n) => !n.hasHs ? [] : [
  dHs24Set(rows),
  S("hnFiltered", rows, "ySnow"),
  S("hn24Filtered", rows, "ySnow", { borderDash: [5, 3] })
];
/* H2O 1 h as a step line; H2O 24 h as a dotted line through the 06:00 totals. */
const h2o1Set = (rows, axis) => S("h2o1", rows, axis, { stepped: "after", borderWidth: 1.4 });
const h2o24Set = (rows, axis) => line(SERIES.h2o24.label, SERIES.h2o24.color, rows.map((r) => ({ x: r.t, y: r.h2o24 || null })), axis,
  { borderDash: [2, 3], borderWidth: 2, spanGaps: true, pointRadius: 3, pointStyle: "rectRot" });
const errorSet = (rows, n) => !n.hasHs ? [] : [line(SERIES.errorHs.label, SERIES.errorHs.color, rows.map((r) => ({ x: r.t, y: r.errorHs ? 1 : null })), "yFlag",
  { showLine: false, pointRadius: 2, pointStyle: "rect", noTooltip: true })];
const refSets = (rows, axis) => WIND_REFERENCES.map((v) => line(`${v} km/h reference`, shade(WIND_REFERENCE), rows.map((x) => ({ x: x.t, y: v })), axis,
  { borderWidth: 1.2, borderDash: [6, 4], noTooltip: true, alwaysOn: true }));
const windSets = (rows, n, axis) => [
  line(SERIES.wspd.label, SERIES.wspd.color, windPts(rows, "wspd", "dir"), axis, { borderWidth: LINE_FINE }),
  line(SERIES.mxSpd.label, SERIES.mxSpd.color, windPts(rows, "mxSpd", n.gustDir), axis, { borderWidth: LINE_FINE })
];
/* Ben's feedback (20 Dec 2026): wind and temperature lines finer, and see-through on the combined
   (Power BI) graph, so the precipitation lines show through. Arrows and legend keep the full colour. */
const LINE_FINE = 1.3;
const soft = (ds) => ({ ...ds, borderWidth: 1.1, borderColor: alpha(ds.borderColor, 0.6), arrowColor: ds.borderColor, legendColor: ds.legendColor || ds.borderColor });
/* The pair's extra sources, labelled with their station. */
/* Temperature lines by station (Ben, 20 Dec 2026): temp high = hourly mean at the high-elevation (HS_2)
   station, temp low = hourly mean at the treeline or snow station (the pair's primary), temp valley =
   hourly mean at a valley-bottom station (Vermillion; Boulder is one itself). Valley is solid pale pink. */
const VALLEY_STYLE = { borderWidth: 1.6 };
const temp2Set = (rows, pair, n, axis) => !n.hasTemp2 ? [] : [line(`Temp valley · ${STATION_NAMES[pair.temp2] || pair.temp2} (°C)`, SERIES.tempAvg2.color, pts(rows, "tempAvg2"), axis, VALLEY_STYLE)];
const tempStationSets = (rows, pair, n, axis) => [
  ...(n.hasTempUp ? [line(`Temp high · ${STATION_NAMES[pair.hs2] || pair.hs2} (°C)`, SERIES.tempUp.color, pts(rows, "tempUp"), axis, { borderWidth: LINE_FINE })] : []),
  pair.valley
    ? line(`Temp valley · ${n.hsName} (°C)`, SERIES.tempAvg2.color, pts(rows, "tempLo"), axis, VALLEY_STYLE)
    : line(`Temp low · ${n.hsName} (°C)`, SERIES.tempLo.color, pts(rows, "tempLo"), axis, { borderWidth: LINE_FINE }),
  ...temp2Set(rows, pair, n, axis)
];
const tempSub = (pair, n) => `Hourly mean temperature (°C) by station: ${[
  n.hasTempUp ? `high ${STATION_NAMES[pair.hs2] || pair.hs2}` : null,
  pair.valley ? null : `low ${n.hsName}`,
  pair.valley ? `valley ${n.hsName}` : n.hasTemp2 ? `valley ${STATION_NAMES[pair.temp2] || pair.temp2}` : null
].filter(Boolean).join(", ")}`;
const hsAltSet = (rows, pair, n) => !n.hasHsAlt ? [] : [line(`HS ${STATION_NAMES[pair.hsAlt] || pair.hsAlt} (cm)`, SERIES.hsAlt.color, pts(rows, "hsAlt"), "ySnow", { borderWidth: 1.6, borderDash: [4, 3] })];
const swSet = (rows, n, axis) => !n.hasSw ? [] : [line(`Snow scale ${n.hsName} SWE (mm)`, SERIES.sw.color, pts(rows, "sw"), axis, { borderWidth: 2, spanGaps: 3 * HOUR_MS })];
const maxOf = (rows, keys) => rows.reduce((m, r) => keys.reduce((mm, k) => (r[k] != null && r[k] > mm ? r[k] : mm), m), -Infinity);

/* Power BI view: everything on one graph, cm on the gold primary axis fixed at -15..290, the rest on
   the secondary axis fixed at -40..100 (both widen if the data go past them). */
function pbiDatasets(rows, pair, n) {
  return [
    ...hsSets(rows, pair, n, true),
    ...hsAltSet(rows, pair, n),
    ...snowSets(rows, n),
    ...tempStationSets(rows, pair, n, "yOther").map(soft),
    ...windSets(rows, n, "yOther").map(soft),
    ...rhSet(rows, n, "yOther"),
    ...refSets(rows, "yOther"),
    { ...h2o1Set(rows, "yOther"), borderWidth: 2 },
    h2o24Set(rows, "yOther"),
    ...errorSet(rows, n)
  ];
}
function pbiScales(rows) {
  const top = Math.max(290, Math.ceil(maxOf(rows, ["hs", "hs2", "hsAlt"]) + 10));
  const top2 = Math.max(100, Math.ceil(maxOf(rows, ["mxSpd", "wspd", "h2o24"]) + 5));
  return {
    ySnow: { title: "cm", accent: "snow", opts: { min: -15, max: top } },
    yOther: { title: "°C · km/h · % · mm", secondary: true, opts: { min: -40, max: top2 } },
    yFlag: { hidden: true, opts: { min: 0, max: 1.04 } }
  };
}

/* Panels view: one graph per kind of measure, sharing the time axis and the hover. */
function drawPanels(host, rows, data, pair, n, ctx, opts) {
  const parts = [];
  const plan = [];
  if (n.hasHs) {
    parts.push({ kind: "chart", title: "Snow", sub: "HS, 24 h change and filtered new snow (cm); grey marks along the top are hours with no valid HS", size: opts.size || "panel" });
    plan.push(["snow", [...hsSets(rows, pair, n, true), ...hsAltSet(rows, pair, n), ...snowSets(rows, n), ...errorSet(rows, n)],
      { ySnow: { title: "cm", accent: "snow", opts: { suggestedMin: 0 } }, yFlag: { hidden: true, opts: { min: 0, max: 1.04 } } }, [SERIES.hn24Filtered.label]]);
  }
  if (opts.temp !== false) {
    parts.push({ kind: "chart", title: "Temperature and humidity", sub: `${tempSub(pair, n)}; relative humidity (%)${n.rhName ? ` from ${n.rhName}` : ""}`, size: opts.size || "panel" });
    plan.push(["temp", [...tempStationSets(rows, pair, n, "yT"),
      line("0 °C", "#8A8F94", rows.map((r) => ({ x: r.t, y: 0 })), "yT", { borderWidth: 1, noTooltip: true, noLegend: true }),
      ...rhSet(rows, n, "yRh")],
      { yT: { title: "°C" }, yRh: { title: "RH %", secondary: true, opts: { min: 0, max: 100 } } }, []]);
  }
  if (opts.wind !== false) {
    parts.push({ kind: "chart", title: "Wind", sub: `Average and maximum wind (km/h) with 25, 40 and 60 km/h reference lines; arrows point the way the wind blows${n.gustDir === "dir" ? " (gust arrows use the average direction: no gust direction is sent)" : ""}`, size: opts.size || "panel" });
    plan.push(["wind", [...windSets(rows, n, "yW"), ...refSets(rows, "yW")], { yW: { title: "km/h", accent: "wind", opts: { beginAtZero: true } } }, []]);
  }
  if (n.hasRain || n.hasSw) {
    parts.push({ kind: "chart", title: "Precipitation", sub: `H2O 1 h (step) and the 24 h total to 06:00 (mm) from the ${n.rainName} gauge${n.hasSw ? `; ${n.hsName} snow scale water equivalent (mm, its own axis)` : ""}`, size: opts.size || "panel" });
    plan.push(["rain", [h2o1Set(rows, "yP"), h2o24Set(rows, "yP"), ...swSet(rows, n, "ySw")],
      { yP: { title: "mm", opts: { beginAtZero: true } }, ...(n.hasSw ? { ySw: { title: "snow scale mm", secondary: true, opts: { beginAtZero: true } } } : {}) }, []]);
  } else {
    parts.push({ kind: "note", title: "Precipitation", text: `No precipitation gauge reports for ${n.rainName} in this range.` });
    plan.push(null);
  }
  if (!n.hasHs) { parts.unshift({ kind: "note", title: "Snow", text: noHsText(n) }); plan.unshift(null); }
  const slots = layout(host, opts.title, opts.sub, [{ kind: "header" }, ...parts]);
  const sync = syncGroup();
  plan.forEach((pl, i) => {
    if (!pl) return;
    const [id, sets, scales, hidden] = pl;
    timeChart(slots[i + 1], rows, sets, scales, `${opts.legendKey}-${id}`, hidden, ctx, bounds(data), sync);
  });
  return slots;
}

const bounds = (data) => ({ from: data.from, to: data.to });
const seasonSub = (n, res, view) => `${view === "pbi" ? "Temperatures, wind, RH, HS and 24 h change, H2O 1 h and 24 h totals, filtered new snow" : "Snow, temperature, wind and precipitation on one time axis"} · ${resText(res)}${n.hasHs ? ` · HS from ${n.hsName}` : ""}${n.hs2Name ? `, HS_2 from ${n.hs2Name}` : ""}${n.rainName !== n.hsName ? ` · precip from ${n.rainName}` : ""}${n.windName ? ` · wind from ${n.windName}` : ""}. ${HINT}`;

/* Season TimeGraph, Hx TimeGraph (and the graphs on the DataTable tabs). */
function timeGraph(host, data, pair, ctx, { title, table }) {
  reset();
  const { rows, res } = graphRows(data), n = pairNames(pair, data.rows);
  const view = ctx.view || "panels";
  const fullTitle = `${title} · ${data.name}`;
  let tableSlot;
  if (view === "pbi") {
    const parts = [{ kind: "chart", size: table ? "short" : null }];
    if (table) parts.push({ kind: "table" });
    const slots = layout(host, fullTitle, seasonSub(n, res, view), parts);
    timeChart(slots[0], rows, pbiDatasets(rows, pair, n), pbiScales(rows), "lt-season-timegraph", [SERIES.hn24Filtered.label], ctx, bounds(data));
    tableSlot = slots[1];
  } else {
    drawPanels(host, rows, data, pair, n, ctx, { title: fullTitle, sub: seasonSub(n, res, view), legendKey: "lt-panels", size: table ? "panel-short" : "panel" });
    if (table) tableSlot = layout(host, null, null, [{ kind: "table" }], true)[0];
  }
  if (tableSlot) renderTable(tableSlot.host, data.rows, mainColumns(n), data.resolution, undefined, columnLabels(pair));
}
const HS_COLUMNS = ["hs", "hsRaw", "hs2", "dHs1", "dHs24", "hnFiltered", "hn24Filtered"];
const MAIN_COLUMNS = [
  "tempUp", "tempLo", "tempAvg2", "rh", "wspd", "dir", "mxSpd", "mxDir",
  "hs", "hsRaw", "hs2", "hsAlt", "dHs24", "hnFiltered", "hn24Filtered", "h2o1", "h2o24", "h2oTotal", "sw"
];
/* Columns the pair has: optional sources only when the window has them. */
const OPTIONAL = { hs2: "hasHs2", tempUp: "hasTempUp", tempAvg2: "hasTemp2", hsAlt: "hasHsAlt", sw: "hasSw" };
/* Table temperatures by station (Ben, 20 Dec 2026): temp low = the low station, temp high = the high
   (HS_2) station, temp valley = the valley-bottom station (Vermillion; Boulder is one itself). */
export function columnLabels(pair) {
  const nm = (id) => STATION_NAMES[id] || id;
  return {
    tempLo: pair.valley ? `Temp valley · ${nm(pair.primary)}` : `Temp low stn · ${nm(pair.primary)}`,
    ...(pair.hs2 ? { tempUp: `Temp high stn · ${nm(pair.hs2)}` } : {}),
    ...(pair.temp2 ? { tempAvg2: `Temp valley · ${nm(pair.temp2)}` } : {}),
    ...(pair.hsAlt ? { hsAlt: `HS · ${nm(pair.hsAlt)}` } : {}),
    hs: `HS · ${nm(pair.primary)}`,
    ...(pair.hs2 ? { hs2: `HS_2 · ${nm(pair.hs2)}` } : {}),
    ...(pair.precip ? { h2o1: `H2O 1 h · ${nm(pair.precip)}`, h2o24: `H2O 24 h · ${nm(pair.precip)}` } : {}),
    ...(pair.rh ? { rh: `RH · ${nm(pair.rh)}` } : {})
  };
}
const mainColumns = (n) => MAIN_COLUMNS.filter((k) => (!OPTIONAL[k] || n[OPTIONAL[k]]) && (n.hasHs || !HS_COLUMNS.includes(k)));
export const CSV_COLUMNS = MAIN_COLUMNS;

export function renderSeasonTimeGraph(host, data, pair, ctx = {}) {
  timeGraph(host, data, pair, ctx, { title: ctx.title || "Season Time Graph" });
}
export function renderSeasonDataTable(host, data, pair, ctx = {}) {
  timeGraph(host, data, pair, ctx, { title: ctx.title || "Time Graph and Data Table", table: true });
}

/* Power BI "Precipitation Focus": snow and water. */
export function renderPrecipFocus(host, data, pair, ctx = {}) {
  reset();
  const { rows, res } = graphRows(data), n = pairNames(pair, data.rows);
  const title = `Precipitation Focus · ${data.name}`;
  const sub = `HS, 24 h change, filtered new snow, H2O 1 h and 24 h · ${resText(res)}${n.hasHs ? ` · HS from ${n.hsName}` : ""}. ${HINT}`;
  if ((ctx.view || "panels") === "pbi") {
    const [g] = layout(host, title, sub, [{ kind: "chart", size: "short" }]);
    const datasets = [
      ...hsSets(rows, pair, n, true), ...snowSets(rows, n),
      ...hsAltSet(rows, pair, n),
      ...tempStationSets(rows, pair, n, "yOther").map(soft),
      { ...h2o1Set(rows, "yOther"), borderWidth: 2 }, h2o24Set(rows, "yOther"), ...errorSet(rows, n)
    ];
    const sc = pbiScales(rows);
    timeChart(g, rows, datasets, sc, "lt-precip-focus-v2", [], ctx, bounds(data));
  } else {
    drawPanels(host, rows, data, pair, n, ctx, { title, sub, legendKey: "lt-precip-panels", wind: false, size: "panel-short" });
  }
  const [t] = layout(host, null, null, [{ kind: "table" }], true);
  renderTable(t.host, data.rows, [...(n.hasTempUp ? ["tempUp"] : []), "tempLo", ...(n.hasTemp2 ? ["tempAvg2"] : []), "hs", "hsRaw", ...(n.hasHsAlt ? ["hsAlt"] : []), "dHs1", "dHs24", ...(n.hasHs2 ? ["hs2"] : []), "hnFiltered", "hn24Filtered", "h2o1", "h2o24", "h2oTotal", ...(n.hasSw ? ["sw"] : [])]
    .filter((k) => (data.resolution === 1 || !["hsRaw", "dHs1", "h2oTotal"].includes(k)) && (n.hasHs || !HS_COLUMNS.includes(k))), data.resolution, undefined, columnLabels(pair));
}

/* ---- Wind Rose ----
   The main page's wind rose (assets/wind-rose.js, Ben 19 Dec 2026): spokes for the direction the wind
   comes from, stacked by CAA OGRS speed class. One rose for the average wind, one for the maximum
   (gust). No station sends a gust direction today, so the gust rose then uses the hour's average
   direction and says so. */
export function renderWindRose(host, data, pair, ctx = {}) {
  reset();
  const hourly = data.rows;
  const { rows, res } = graphRows(data);
  const n = pairNames(pair, hourly);
  const gustTitle = n.gustDir === "mxDir" ? "Maximum wind (gust)" : "Maximum wind (gust), by the hour's average direction";
  const [r, g, t] = layout(host, `Wind Rose · ${data.name}`,
    `${data.resolution === 1 ? "Hours" : "Days"} of wind from each direction, stacked by CAA OGRS wind speed class (km/h) · graph ${resText(res)}. ${HINT}`,
    [{ kind: "rose-pair", titles: ["Average wind", gustTitle] },
     { kind: "chart", size: "short", title: "Wind speed and direction", sub: "Average and maximum wind with 25, 40 and 60 km/h reference lines; arrows point the way the wind blows toward" }, { kind: "table" }]);
  const c = themeColours();
  cleanups.push(window.WindRose.render(r.canvases[0], window.WindRose.count(hourly, "dir", "wspd"), c));
  cleanups.push(window.WindRose.render(r.canvases[1], window.WindRose.count(hourly, n.gustDir, "mxSpd"), c));
  const datasets = [
    ...windSets(rows, n, "ySpeed").map((d) => ({ ...d, borderWidth: 2 })),
    ...refSets(rows, "ySpeed"),
    line("Avg direction (°)", SERIES.wspd.color, pts(rows, "dir"), "yDir", { showLine: false, pointRadius: 1.6 }),
    ...(n.gustDir === "mxDir" ? [line("Max direction (°)", SERIES.mxSpd.color, pts(rows, "mxDir"), "yDir", { showLine: false, pointRadius: 1.6 })] : [])
  ];
  timeChart(g, rows, datasets, {
    ySpeed: { title: "km/h", accent: "wind", opts: { beginAtZero: true } },
    yDir: { title: "direction °", secondary: true, step: 90, opts: { min: 0, max: 360 } }
  }, "lt-wind-rose", ["Avg direction (°)", "Max direction (°)"], ctx, bounds(data));
  renderTable(t.host, hourly, ["wspd", "dir", "mxSpd", "mxDir"], data.resolution);
}

/* ---- Historic tabs ---- */

export function renderHxTimeGraph(host, data, pair, ctx = {}) {
  timeGraph(host, data, pair, ctx, { title: "Historic Time Graph" });
}
export function renderHxDataTable(host, data, pair, ctx = {}) {
  timeGraph(host, data, pair, ctx, { title: "Historic Time Graph and Data Table", table: true });
}

/* Power BI "Hx HS": snow height over every season. */
export function renderHxHs(host, data, pair, ctx = {}) {
  reset();
  const { rows, res } = graphRows(data), n = pairNames(pair, data.rows);
  if (!n.hasHs) { layout(host, `Historic Snow Height · ${data.name}`, null, [{ kind: "note", text: noHsText(n) }]); return; }
  const [g] = layout(host, `Historic Snow Height · ${data.name}`,
    `HS from ${n.hsName}${n.hs2Name ? ` and HS_2 from ${n.hs2Name}` : ""} · ${resText(res)}. ${HINT}`, [{ kind: "chart" }]);
  timeChart(g, rows, hsSets(rows, pair, n, true), { ySnow: { title: "cm", opts: { beginAtZero: true } } }, "lt-hx-hs", [], ctx, bounds(data));
}

/* Season stacks (Power BI "Hx HS stack", "Hx Temp stack"): one line per season on a 1 July to 30 June
   axis. Audit, 20 Dec 2026: a shaded band for the range of past seasons with their median, so this
   season reads against normal; a season picker; hover highlights a season; gaps stay gaps. */
const MONTH_TICKS = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"];
const DAY_MS = 24 * HOUR_MS;
function seasonSeries(rows, key, smooth) {
  const bySeason = new Map();
  for (const r of rows) {
    if (!r.season) continue;
    if (!bySeason.has(r.season)) bySeason.set(r.season, []);
    bySeason.get(r.season).push({ x: Math.round((r.t - seasonStartMs(r.season)) / DAY_MS), y: r[key] ?? null });
  }
  for (const [s, list] of bySeason) {
    let pts2 = list.filter((p) => p.y != null);
    if (smooth) pts2 = movingMean(pts2, smooth);
    const out = [];
    pts2.forEach((p, i) => { if (i && p.x - pts2[i - 1].x > 1) out.push({ x: pts2[i - 1].x + 1, y: null }); out.push(p); });
    bySeason.set(s, out);
  }
  for (const [s, list] of bySeason) if (!list.length) bySeason.delete(s);
  return bySeason;
}
function normalBand(bySeason, exclude) {
  const byDay = new Map();
  for (const [s, list] of bySeason) {
    if (s === exclude) continue;
    for (const p of list) { if (p.y == null) continue; if (!byDay.has(p.x)) byDay.set(p.x, []); byDay.get(p.x).push(p.y); }
  }
  const days = [...byDay.keys()].sort((a, b) => a - b);
  const q = (v, f) => { const s = [...v].sort((a, b) => a - b); const i = (s.length - 1) * f, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
  const r1 = (v) => Math.round(v * 10) / 10;
  return {
    min: days.map((d) => ({ x: d, y: byDay.get(d).length >= 3 ? r1(Math.min(...byDay.get(d))) : null })),
    max: days.map((d) => ({ x: d, y: byDay.get(d).length >= 3 ? r1(Math.max(...byDay.get(d))) : null })),
    med: days.map((d) => ({ x: d, y: byDay.get(d).length >= 3 ? r1(q(byDay.get(d), 0.5)) : null }))
  };
}
const stackPicks = new Map(); // legendKey -> "normal" | "all"
function stackChart(host, data, key, title, sub, unit, legendKey, opts = {}) {
  reset();
  const bySeason = seasonSeries(data.rows, key, opts.smooth);
  const seasons = [...bySeason.keys()].sort();
  if (!seasons.length) { layout(host, title, null, [{ kind: "note", text: opts.emptyText || "No data for this station." }]); return; }
  const current = seasonOf(Date.now());
  const pick = stackPicks.get(legendKey) || "normal";
  const [g] = layout(host, title, sub, [{ kind: "chart" }]);
  /* Season picker under the subtitle. */
  const bar = document.createElement("div"); bar.className = "range-chip-row lt-stack-pick";
  for (const [id, label] of [["normal", "This season against past seasons"], ["all", "Every season"], ...(opts.extraChips || [])]) {
    const b = document.createElement("button"); b.type = "button"; b.className = "chip" + ((id === pick || id === opts.activeExtra) ? " active" : ""); b.textContent = label;
    b.addEventListener("click", () => { if (opts.onChip?.(id)) return; stackPicks.set(legendKey, id); stackChart(host, data, key, title, sub, unit, legendKey, opts); });
    bar.appendChild(b);
  }
  g.panel.querySelector(".panel-header").after(bar);
  const c = themeColours();
  const band = normalBand(bySeason, current);
  const pastCount = seasons.filter((s) => s !== current).length;
  const datasets = [
    line(`Range of ${pastCount} past seasons`, c.faint, band.max, "y", { borderWidth: 0, pointRadius: 0, pointHoverRadius: 0, noTooltip: true, spanGaps: true, legendColor: alpha("#8A8F94", 0.5) }),
    line("Range (low)", c.faint, band.min, "y", { borderWidth: 0, pointRadius: 0, pointHoverRadius: 0, fill: "-1", backgroundColor: alpha("#8A8F94", 0.22), noTooltip: true, noLegend: true, spanGaps: true }),
    line("Median of past seasons", c.text, band.med, "y", { borderWidth: 1.6, borderDash: [6, 4], spanGaps: true }),
    ...seasons.map((s, i) => line(s, s === current ? c.strong : SEASON_PALETTE[i % SEASON_PALETTE.length], bySeason.get(s), "y",
      { borderWidth: s === current ? 3.2 : 1.6, season: s }))
  ];
  const monthStart = MONTH_TICKS.map((_, m) => Math.round((Date.UTC(2001, 6 + m, 1) - Date.UTC(2001, 6, 1)) / DAY_MS));
  let hovered = -1;
  const chart = new Chart(g.canvas, {
    type: "line", data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, normalized: true,
      interaction: { mode: "nearest", axis: "xy", intersect: false },
      onHover: (e, els) => {
        const i = els.length && datasets[els[0].datasetIndex].season ? els[0].datasetIndex : -1;
        if (i === hovered) return;
        hovered = i;
        datasets.forEach((d, k) => {
          if (!d.season) return;
          const base = d.season === current ? 3.2 : 1.6;
          d.borderWidth = i === -1 ? base : k === i ? base + 1.6 : 1;
          d.borderColor = i === -1 || k === i ? d.backgroundColor : alpha(/^#[0-9a-f]{6}$/i.test(d.backgroundColor) ? d.backgroundColor : "#8A8F94", 0.3);
        });
        chart.update("none");
      },
      plugins: { legend: { display: false }, tooltip: {
        filter: (item) => !item.dataset.noTooltip && item.raw?.y != null,
        callbacks: {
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
  /* "This season against past seasons" hides the past season lines; "Every season" shows them all. */
  const past = seasons.filter((s) => s !== current);
  const lastSeason = past[past.length - 1];
  const hiddenNow = pick === "normal" ? past.filter((s) => s !== lastSeason) : [];
  drawLegend(g.legend, chart, `${legendKey}-${pick}`, hiddenNow);
}
const dayLabel = (day) => new Date(Date.UTC(2001, 6, 1) + day * DAY_MS).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
function movingMean(points, n) {
  return points.map((p, i) => {
    const w = points.slice(Math.max(0, i - n + 1), i + 1).filter((q) => p.x - q.x < n);
    return { x: p.x, y: Math.round((w.reduce((a, q) => a + q.y, 0) / w.length) * 10) / 10 };
  });
}
export function renderHsStack(host, data, pair) {
  const n = pairNames(pair, data.rows);
  stackChart(host, data, "hs", `Average Daily Snow Height by Season · ${data.name}`,
    "Daily mean HS, 1 July to 30 June. The current season is the thick line, last season is shown too, and the band is the range of every past season with its median. Hover a line to pick it out; click a legend entry to show or hide it.",
    "cm", "lt-hs-stack", { y: { beginAtZero: true }, emptyText: noHsText(n) });
}
/* Hx Temp stack: the Power BI page plots the daily low under the title "Average Daily Temperature";
   the web version offers both, the daily mean (7-day running mean) by default. */
let tempStackKey = (() => { try { return localStorage.getItem("lt-temp-stack") || "tempAvg"; } catch (e) { return "tempAvg"; } })();
export function renderTempStack(host, data) {
  const low = tempStackKey === "tempLow";
  stackChart(host, data, tempStackKey, `${low ? "Daily Low Temperature" : "Average Daily Temperature"} by Season · ${data.name}`,
    `${low ? "Daily low air temperature (as the Power BI page plots)" : "Daily mean air temperature"}, 7-day running mean, 1 July to 30 June. The current season is the thick line; the band is the range of every past season with its median.`,
    "°C", `lt-temp-stack-${tempStackKey}`, {
      smooth: 7,
      extraChips: [["k:tempAvg", "Daily mean"], ["k:tempLow", "Daily low (Power BI)"]],
      activeExtra: `k:${tempStackKey}`,
      onChip: (id) => {
        if (!id.startsWith("k:")) return false;
        tempStackKey = id.slice(2);
        try { localStorage.setItem("lt-temp-stack", tempStackKey); } catch (e) {}
        renderTempStack(host, data);
        return true;
      }
    });
}
