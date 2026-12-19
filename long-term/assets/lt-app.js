/* Long-term tool: page state, tabs, slicers and data loading. One tab per Power BI page, in the
   report's order. State lives in the URL hash so a view can be shared:
   #tab=season-timegraph&pair=bosworth&from=2026-12-05&to=2026-12-19 */
import { PAIRS, pairById } from "./lt-pairs.js";
import { seasonStartMs, HOUR_MS, SITE_OFFSET_MS } from "./lt-qc.js";
import { renderSeasonTimeGraph } from "./lt-charts.js";

const TABS = [
  { id: "hx-hs",              label: "Hx HS",                  phase: 3 },
  { id: "hx-hs-stack",        label: "Hx HS stack",            phase: 3 },
  { id: "hx-temp-stack",      label: "Hx Temp stack",          phase: 3 },
  { id: "hx-timegraph",       label: "Hx TimeGraph",           phase: 3 },
  { id: "hx-datatable",       label: "Hx TimeGraph DataTable", phase: 3 },
  { id: "season-timegraph",   label: "Season TimeGraph",       render: renderSeasonTimeGraph },
  { id: "season-datatable",   label: "TimeGraph DataTable",    phase: 2 },
  { id: "precip-focus",       label: "Precipitation Focus",    phase: 2 },
  { id: "wind-rose",          label: "Wind Rose",              phase: 2 }
];
const DEFAULT_TAB = "season-timegraph";
const DEFAULT_DAYS = 14;
const DAY_MS = 24 * HOUR_MS;

const $ = (id) => document.getElementById(id);
const state = { tab: DEFAULT_TAB, pair: PAIRS[0].id, from: null, to: null, quick: String(DEFAULT_DAYS) };
let loadSeq = 0;
const cache = new Map();

/* Dates in the inputs are site-clock (UTC-6) calendar days. */
const dayStr = (ms) => new Date(ms + SITE_OFFSET_MS).toISOString().slice(0, 10);
const dayStartMs = (s) => Date.parse(s + "T00:00:00Z") - SITE_OFFSET_MS;

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (TABS.some((t) => t.id === h.get("tab"))) state.tab = h.get("tab");
  if (pairById(h.get("pair"))) state.pair = h.get("pair");
  if (/^\d{4}-\d{2}-\d{2}$/.test(h.get("from") || "")) { state.from = h.get("from"); state.quick = null; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(h.get("to") || "")) { state.to = h.get("to"); state.quick = null; }
  if (!state.from || !state.to) applyQuick(state.quick || String(DEFAULT_DAYS));
}
function writeHash() {
  const h = new URLSearchParams({ tab: state.tab, pair: state.pair, from: state.from, to: state.to });
  history.replaceState(null, "", "#" + h.toString());
}
function applyQuick(q) {
  const now = Date.now();
  state.quick = q;
  state.to = dayStr(now);
  if (q === "season") {
    const d = new Date(now + SITE_OFFSET_MS);
    const y = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
    state.from = dayStr(seasonStartMs(`${y}-${y + 1}`));
  } else {
    state.from = dayStr(now - (Number(q) - 1) * DAY_MS);
  }
}

function drawControls() {
  $("ltTabs").innerHTML = "";
  for (const t of TABS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "lt-tab"; b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(t.id === state.tab));
    b.textContent = t.label;
    if (t.phase) { const s = document.createElement("span"); s.className = "lt-soon"; s.textContent = "soon"; b.appendChild(s); }
    b.addEventListener("click", () => { state.tab = t.id; update(); });
    $("ltTabs").appendChild(b);
  }
  const sel = $("ltPair");
  if (!sel.options.length) for (const p of PAIRS) sel.add(new Option(p.name, p.id));
  sel.value = state.pair;
  $("ltFrom").value = state.from; $("ltTo").value = state.to;
  for (const b of $("ltQuick").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.days === state.quick));
}

async function fetchRows() {
  const fromMs = dayStartMs(state.from);
  const toMs = Math.min(dayStartMs(state.to) + DAY_MS, Math.ceil(Date.now() / HOUR_MS) * HOUR_MS + HOUR_MS);
  const key = `${state.pair}|${fromMs}|${toMs}`;
  if (!cache.has(key)) {
    const q = new URLSearchParams({ pair: state.pair, from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() });
    cache.set(key, fetch(`/api/longterm?${q}`).then(async (r) => {
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
      return body;
    }));
    cache.get(key).catch(() => cache.delete(key));
  }
  return cache.get(key);
}

function status(text, isError) {
  $("ltMain").innerHTML = "";
  const d = document.createElement("div");
  d.className = "lt-status" + (isError ? " error" : "");
  d.textContent = text;
  $("ltMain").appendChild(d);
}

async function update() {
  drawControls();
  writeHash();
  const tab = TABS.find((t) => t.id === state.tab);
  if (!tab.render) {
    $("ltMain").innerHTML = `<div class="lt-panel lt-placeholder"><h2></h2><p>This page is being rebuilt from the Power BI report and arrives in phase ${tab.phase}.</p></div>`;
    $("ltMain").querySelector("h2").textContent = tab.label;
    return;
  }
  const seq = ++loadSeq;
  status("Loading…");
  try {
    const data = await fetchRows();
    if (seq !== loadSeq) return;
    const r = $("ltRefresh").querySelector("b");
    r.textContent = data.lastRefresh ? window.siteTime.format(Date.parse(data.lastRefresh), { dateStyle: "medium", timeStyle: "short", hour12: false }) + " MT" : "–";
    if (!data.rows.length) { status("No data for this station in this range."); return; }
    tab.render($("ltMain"), data, pairById(state.pair));
  } catch (err) {
    if (seq === loadSeq) status(`Could not load data: ${err.message}`, true);
  }
}

$("ltPair").addEventListener("change", (e) => { state.pair = e.target.value; update(); });
$("ltFrom").addEventListener("change", (e) => { if (e.target.value) { state.from = e.target.value; state.quick = null; if (state.from > state.to) state.to = state.from; update(); } });
$("ltTo").addEventListener("change", (e) => { if (e.target.value) { state.to = e.target.value; state.quick = null; if (state.to < state.from) state.from = state.to; update(); } });
$("ltQuick").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { applyQuick(b.dataset.days); update(); } });
window.addEventListener("hashchange", () => { readHash(); update(); });

readHash();
update();
