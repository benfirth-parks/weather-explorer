/* Long-term tool: page state, tabs, slicers and data loading. One tab per Power BI page, in the
   report's order. The season tabs and the historic tabs keep separate time ranges, as the report's
   pages had separate slicers. State lives in the URL hash so a view can be shared:
   #tab=season-timegraph&pair=bosworth&from=2026-12-05&to=2026-12-19

   Time segments (Ben, 19 Dec 2026): drag across any graph to zoom into that segment; Back returns
   to the range before, Reset to the tab's default. Ranges up to 370 days load hourly data, longer
   ones the daily summaries; the graphs smooth by range width (lt-qc.js resolutionFor). */
import { PAIRS, pairById, pairStations } from "./lt-pairs.js";
import { STATION_COLOURS, STATION_NAMES } from "./lt-colours.js";
import { seasonStartMs, seasonOf, HOUR_MS, SITE_OFFSET_MS } from "./lt-qc.js";
import {
  renderSeasonTimeGraph, renderSeasonDataTable, renderPrecipFocus, renderWindRose,
  renderHxHs, renderHsStack, renderTempStack, renderHxTimeGraph, renderHxDataTable, CSV_COLUMNS, columnLabels
} from "./lt-charts.js";
import { toCsv } from "./lt-table.js";
import { renderSummary, renderAvailability } from "./lt-summary.js";

const DAY_MS = 24 * HOUR_MS;
const HOURLY_MAX_MS = 370 * DAY_MS;
const FIRST_MS = seasonStartMs("2015-2016");

const GROUPS = {
  season: { quick: [["3", "3 d"], ["7", "7 d"], ["14", "14 d"], ["30", "30 d"], ["season", "Season"]], def: "14" },
  hx: { quick: [["365", "1 y"], ["1096", "3 y"], ["1826", "5 y"], ["all", "All"]], def: "all" },
  stack: { quick: [], def: "all" }
};
/* label: plain name; pbi: the Power BI page name, shown under it (audit, 20 Dec 2026). views: the tab has
   the panels / Power BI view switch. cards: the season summary cards show above the graphs. */
const TABS = [
  { id: "hx-hs",            label: "Snow depth, all seasons",       pbi: "Hx HS",                  group: "hx",     render: renderHxHs },
  { id: "hx-hs-stack",      label: "Snow depth by season",          pbi: "Hx HS stack",            group: "stack",  render: renderHsStack },
  { id: "hx-temp-stack",    label: "Temperature by season",         pbi: "Hx Temp stack",          group: "stack",  render: renderTempStack },
  { id: "hx-timegraph",     label: "All weather, all seasons",      pbi: "Hx TimeGraph",           group: "hx",     render: renderHxTimeGraph, views: true },
  { id: "hx-datatable",     label: "All weather and table, all seasons", pbi: "Hx TimeGraph DataTable", group: "hx", render: renderHxDataTable, views: true },
  { id: "season-timegraph", label: "All weather",                   pbi: "Season TimeGraph",       group: "season", render: renderSeasonTimeGraph, views: true, cards: true },
  { id: "season-datatable", label: "All weather and table",         pbi: "TimeGraph DataTable",    group: "season", render: renderSeasonDataTable, views: true, cards: true },
  { id: "precip-focus",     label: "Snow and precipitation",        pbi: "Precipitation Focus",    group: "season", render: renderPrecipFocus, views: true, cards: true },
  { id: "wind-rose",        label: "Wind",                          pbi: "Wind Rose",              group: "season", render: renderWindRose }
];
const DEFAULT_TAB = "season-timegraph";

const $ = (id) => document.getElementById(id);
const state = {
  tab: DEFAULT_TAB, pair: PAIRS[0].id,
  ranges: { season: null, hx: null, stack: null }, // { from, to, quick } in ms
  zoomStack: { season: [], hx: [], stack: [] }
};
let view = (() => { try { return localStorage.getItem("lt-view") === "pbi" ? "pbi" : "panels"; } catch (e) { return "panels"; } })();
let loadSeq = 0;
let lastData = null;
const cache = new Map();

const tabOf = () => TABS.find((t) => t.id === state.tab);
const groupOf = () => tabOf().group;
const range = () => state.ranges[groupOf()];

/* Site-clock (UTC-6) text for the inputs and the hash. */
const local = (ms) => new Date(ms + SITE_OFFSET_MS).toISOString();
const dayStr = (ms) => local(ms).slice(0, 10);
const hashTime = (ms) => (local(ms).slice(11, 16) === "00:00" ? dayStr(ms) : local(ms).slice(0, 16));
const parseLocal = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(s || "")) return null;
  const ms = Date.parse((s.length === 10 ? s + "T00:00" : s) + ":00Z") - SITE_OFFSET_MS;
  return Number.isFinite(ms) ? ms : null;
};
const nowHour = () => Math.ceil(Date.now() / HOUR_MS) * HOUR_MS;

function quickRange(group, q) {
  const to = nowHour();
  if (q === "all") return { from: FIRST_MS, to, quick: q };
  if (q === "season") return { from: seasonStartMs(seasonOf(Date.now())), to, quick: q };
  const days = Number(q);
  const from = group === "season" ? parseLocal(dayStr(to - (days - 1) * DAY_MS)) : to - days * DAY_MS;
  return { from, to, quick: q };
}
function ensureRange(group) {
  if (!state.ranges[group]) state.ranges[group] = quickRange(group, GROUPS[group].def);
}

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (TABS.some((t) => t.id === h.get("tab"))) state.tab = h.get("tab");
  if (pairById(h.get("pair"))) state.pair = h.get("pair");
  const g = groupOf();
  /* q=<quick range> keeps a link rolling ("14 d" stays the last 14 days); from/to are fixed dates. */
  const q = h.get("q");
  const from = parseLocal(h.get("from")), to = parseLocal(h.get("to"));
  if (q && GROUPS[g].quick.some(([id]) => id === q)) state.ranges[g] = quickRange(g, q);
  else if (from != null && to != null && from < to) state.ranges[g] = { from, to, quick: null };
  ensureRange(g);
}
function writeHash() {
  const r = range();
  const h = new URLSearchParams({ tab: state.tab, pair: state.pair });
  if (groupOf() !== "stack") {
    if (r.quick) h.set("q", r.quick);
    else { h.set("from", hashTime(r.from)); h.set("to", hashTime(r.to)); }
  }
  history.replaceState(null, "", "#" + h.toString());
}

const TAB_GROUPS = [["Historic", ["hx-hs", "hx-hs-stack", "hx-temp-stack", "hx-timegraph", "hx-datatable"]],
  ["This season", ["season-timegraph", "season-datatable", "precip-focus", "wind-rose"]]];
function drawControls() {
  const g = groupOf(), r = range();
  $("ltTabs").innerHTML = "";
  for (const [groupLabel, ids] of TAB_GROUPS) {
    const h = document.createElement("div"); h.className = "lt-tab-group"; h.textContent = groupLabel;
    $("ltTabs").appendChild(h);
    for (const id of ids) {
      const t = TABS.find((x) => x.id === id);
      const b = document.createElement("button");
      b.type = "button"; b.className = "lt-tab"; b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(t.id === state.tab));
      b.title = `Power BI page: ${t.pbi}`;
      const nm = document.createElement("span"); nm.textContent = t.label;
      const pb = document.createElement("span"); pb.className = "lt-tab-pbi"; pb.textContent = t.pbi;
      b.append(nm, pb);
      b.addEventListener("click", () => selectTab(t.id));
      $("ltTabs").appendChild(b);
    }
  }
  /* Narrow screens: the same pages as a menu. */
  const sel = $("ltTabSelect");
  sel.innerHTML = "";
  for (const [groupLabel, ids] of TAB_GROUPS) {
    const og = document.createElement("optgroup"); og.label = groupLabel;
    for (const id of ids) {
      const t = TABS.find((x) => x.id === id);
      const o = document.createElement("option"); o.value = t.id; o.textContent = `${t.label} (${t.pbi})`; o.selected = t.id === state.tab;
      og.appendChild(o);
    }
    sel.appendChild(og);
  }
  $("ltPairList").innerHTML = "";
  for (const p of PAIRS) {
    const item = document.createElement("div");
    item.className = "station-item" + (p.id === state.pair ? " active" : "");
    item.tabIndex = 0; item.setAttribute("role", "radio"); item.setAttribute("aria-checked", String(p.id === state.pair));
    const sw = document.createElement("span"); sw.className = "station-swatch"; sw.style.background = STATION_COLOURS[p.primary] || "#888";
    const info = document.createElement("div"); info.className = "station-info";
    const nm = document.createElement("div"); nm.className = "station-name"; nm.textContent = p.name;
    const meta = document.createElement("div"); meta.className = "station-meta";
    meta.textContent = pairStations(p).map((id) => STATION_NAMES[id] || id).join(" · ");
    info.append(nm, meta); item.append(sw, info);
    const pick = () => { if (state.pair !== p.id) { state.pair = p.id; update(); } };
    item.addEventListener("click", pick);
    item.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } });
    $("ltPairList").appendChild(item);
  }
  $("ltRangeSection").hidden = g === "stack";
  $("ltFrom").value = dayStr(r.from);
  $("ltTo").value = dayStr(r.to - 1);
  $("ltQuick").innerHTML = "";
  for (const [q, label] of GROUPS[g].quick) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip" + (r.quick === q ? " active" : ""); b.dataset.q = q; b.textContent = label;
    $("ltQuick").appendChild(b);
  }
  $("ltBack").disabled = !state.zoomStack[g].length;
  $("ltZoomInfo").textContent = r.quick ? "" : `${fmtSpan(r.to - r.from)} selected · drag across a graph to zoom further`;
}
const fmtSpan = (ms) => {
  const h = Math.round(ms / HOUR_MS);
  return h < 48 ? `${h} h` : h < 24 * 60 ? `${Math.round(h / 24)} days` : h < 24 * 730 ? `${Math.round(h / 24 / 30.4)} months` : `${(h / 24 / 365.25).toFixed(1)} years`;
};

function selectTab(id) { state.tab = id; ensureRange(groupOf()); update(); }

function setRange(r, { pushZoom = false } = {}) {
  const g = groupOf();
  if (pushZoom) state.zoomStack[g].push(range());
  else state.zoomStack[g] = [];
  state.ranges[g] = r;
  update();
}

async function getJSON(url) {
  if (!cache.has(url)) {
    const p = fetch(url).then(async (res) => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      return body;
    });
    cache.set(url, p);
    p.then((b) => { if (b.pending?.length) setTimeout(() => cache.delete(url), 60_000); }, () => cache.delete(url));
  }
  return cache.get(url);
}
/* Hourly rows for ranges up to 370 days, daily summaries beyond (and for the stack tabs). */
async function loadData() {
  const g = groupOf(), r = range();
  const daily = g === "stack" || r.to - r.from > HOURLY_MAX_MS;
  if (daily) {
    const d = await getJSON(`/api/longterm-daily?pair=${encodeURIComponent(state.pair)}`);
    const rows = g === "stack" ? d.rows : d.rows.filter((x) => x.t >= r.from && x.t < r.to);
    return { ...d, rows, resolution: 24, from: r.from, to: r.to };
  }
  const q = new URLSearchParams({ pair: state.pair, from: new Date(r.from).toISOString(), to: new Date(Math.min(r.to, nowHour())).toISOString() });
  const d = await getJSON(`/api/longterm?${q}`);
  return { ...d, resolution: 1, from: r.from, to: r.to };
}

/* #ltMain holds the toolbar (data availability, view switch, CSV), the summary cards and the graphs. */
const main = $("ltMain");
const bar = document.createElement("div"); bar.className = "lt-toolbar";
const cards = document.createElement("div"); cards.className = "lt-cards";
const chartsHost = document.createElement("div"); chartsHost.className = "lt-charts";
main.innerHTML = ""; main.append(bar, cards, chartsHost);

function status(text, isError) {
  chartsHost.innerHTML = ""; cards.innerHTML = ""; bar.innerHTML = "";
  const d = document.createElement("div");
  d.className = "lt-status" + (isError ? " error" : "");
  d.textContent = text;
  chartsHost.appendChild(d);
}

function drawToolbar(data, tab) {
  bar.innerHTML = "";
  bar.appendChild(renderAvailability(data, pairById(state.pair)));
  const right = document.createElement("div"); right.className = "lt-toolbar-actions";
  if (tab.views) {
    const seg = document.createElement("div"); seg.className = "lt-seg"; seg.setAttribute("role", "group"); seg.setAttribute("aria-label", "Graph view");
    for (const [id, label, tip] of [["panels", "Panels", "One graph per measure on a shared time axis"], ["pbi", "Power BI view", "Everything on one graph, as in the Power BI report"]]) {
      const b = document.createElement("button"); b.type = "button"; b.className = "chip" + (view === id ? " active" : ""); b.textContent = label; b.title = tip;
      b.setAttribute("aria-pressed", String(view === id));
      b.addEventListener("click", () => { if (view === id) return; view = id; try { localStorage.setItem("lt-view", id); } catch (e) {} update(); });
      seg.appendChild(b);
    }
    right.appendChild(seg);
  }
  if (groupOf() !== "stack") {
    const csv = document.createElement("button"); csv.type = "button"; csv.className = "btn btn-ghost"; csv.textContent = "Download CSV";
    csv.title = "The rows behind this view (hourly up to a year, daily beyond)";
    csv.addEventListener("click", () => {
      const blob = new Blob([toCsv(data.rows, CSV_COLUMNS, data.resolution, columnLabels(pairById(state.pair)))], { type: "text/csv" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
      a.download = `${state.pair}_${dayStr(data.from ?? data.rows[0].t)}_${dayStr((data.to ?? data.rows[data.rows.length - 1].t) - 1)}.csv`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    right.appendChild(csv);
  }
  bar.appendChild(right);
}

async function update() {
  drawControls();
  writeHash();
  const tab = tabOf();
  const seq = ++loadSeq;
  status("Loading…");
  try {
    const data = await loadData();
    if (seq !== loadSeq) return;
    const b = $("ltRefresh").querySelector("b");
    if (data.lastRefresh) b.textContent = window.siteTime.format(Date.parse(data.lastRefresh), { dateStyle: "medium", timeStyle: "short", hour12: false }) + " MT";
    if (!data.rows.length) {
      status(data.pending?.length ? "The historic summaries for this station are still being built. Try again in a minute." : "No data for this station in this range.");
      return;
    }
    lastData = data;
    drawToolbar(data, tab);
    cards.innerHTML = "";
    if (tab.cards) renderSummary(cards, data, pairById(state.pair), () => getJSON(`/api/longterm-daily?pair=${encodeURIComponent(state.pair)}`), () => seq === loadSeq);
    tab.render(chartsHost, data, pairById(state.pair), {
      view,
      onSelect: (from, to) => {
        const f = Math.floor(from / HOUR_MS) * HOUR_MS, t = Math.ceil(to / HOUR_MS) * HOUR_MS;
        if (t - f >= 2 * HOUR_MS) setRange({ from: f, to: t, quick: null }, { pushZoom: true });
      },
      onBack: () => back()
    });
    if (data.pending?.length) {
      const n = document.createElement("div");
      n.className = "lt-pending";
      n.textContent = `Still building: ${data.pending.join(", ")}. These seasons fill in within the hour.`;
      chartsHost.prepend(n);
    }
  } catch (err) {
    if (seq === loadSeq) status(`Could not load data: ${err.message}`, true);
  }
}
function back() {
  const s = state.zoomStack[groupOf()];
  if (!s.length) return;
  state.ranges[groupOf()] = s.pop();
  update();
}

$("ltFrom").addEventListener("change", (e) => {
  const f = parseLocal(e.target.value); if (f == null) return;
  const r = range(); setRange({ from: f, to: Math.max(r.to, f + DAY_MS), quick: null });
});
$("ltTo").addEventListener("change", (e) => {
  const t = parseLocal(e.target.value); if (t == null) return;
  const r = range(); setRange({ from: Math.min(r.from, t), to: t + DAY_MS, quick: null });
});
$("ltTabSelect").addEventListener("change", (e) => selectTab(e.target.value));
$("ltQuick").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setRange(quickRange(groupOf(), b.dataset.q)); });
$("ltBack").addEventListener("click", back);
$("ltReset").addEventListener("click", () => setRange(quickRange(groupOf(), GROUPS[groupOf()].def)));
window.addEventListener("hashchange", () => { readHash(); update(); });
window.addEventListener("lt-theme", () => update());

readHash();
update();
