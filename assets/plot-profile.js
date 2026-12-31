import {dataKindTag} from './data-kind.js';
import {feedbackBox} from './plot-feedback.js';
import {appendAwsome, loadAwsome, awsomeTop, sharedScale, awsomeShown} from './awsome-panel.js';
import {AWSOME_POINTS} from './awsome-data.js';
import {PAIR_PLOTS, PIT_MAX_AGE_DAYS, HARDNESS, simTemps, hardnessLabel, ageDays, pitIsCurrent} from './plot-profile-data.js';

/* Study-plot snow profile panel inside an expanded pair card: the latest simulated profile from the
   Banff Snowpack site and, beside it, the latest observed pit when it is under PIT_MAX_AGE_DAYS old.
   Each profile is hand-hardness bars by height above ground plus a temperature trace in its own panel,
   drawn as in the Banff Snowpack site. All data text is inserted as text, never as HTML. */
const NS = 'http://www.w3.org/2000/svg';
/* Grain colours of Horton et al. (2020), as on the AWSOME dashboards and the Banff Snowpack site. New snow and
   graupel share a colour. GRAIN_EDGE is a thin outline, so the pale colours show on white. */
const GRAIN_EDGE = 'rgba(60,60,60,.55)';
const GRAIN = {
  PP: ['#ffde00', 'Precipitation particles'], PPgp: ['#ffde00', 'Graupel'], MM: ['#999999', 'Machine-made'],
  DF: ['#f1f501', 'Decomposing and fragmented'], RG: ['#ffccd9', 'Rounded grains'],
  FC: ['#b2edff', 'Faceted crystals'], FCxr: ['#dacef4', 'Rounding faceted'], DH: ['#4678e8', 'Depth hoar'],
  SH: ['#ee3a1d', 'Surface hoar'], MF: ['#d5ebb5', 'Melt forms'], MFcr: ['#addd8e', 'Melt-freeze crust'],
  IF: ['#a3ddbb', 'Ice formation']
};
const KEY_GRAINS = ['PP', 'DF', 'RG', 'FC', 'FCxr', 'DH', 'SH', 'MF', 'MFcr'];
const TEMP_COLOR = '#d9472b';
const clock = new Intl.DateTimeFormat('en-CA', {timeZone: 'Etc/GMT+6', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
const day = new Intl.DateTimeFormat('en-CA', {timeZone: 'Etc/GMT+6', year: 'numeric', month: 'short', day: 'numeric'});
const requests = new Map();
const MEMORY_MS = 10 * 60000;

const grainOf = g => GRAIN[g] || GRAIN[String(g || '').slice(0, 2)] || null;
const grainColor = g => grainOf(g)?.[0] || '#9a9a9a';
const grainName = g => (g ? `${grainOf(g)?.[1] || 'Unclassified'} (${g})` : 'Grain form not recorded');
function sv(tag, attrs, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}
function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}
function age(t) {
  const d = ageDays(t);
  if (d === null) return '';
  if (d < 1) return `${Math.max(0, Math.round(d * 24))} h ago`;
  return `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'} ago`;
}

/* Data source: /api/plot-profile (real Banff Snowpack model runs and pits). ?plotprofiles=off hides the panel. */
const MODE = (() => {
  try { return new URLSearchParams(location.search).get('plotprofiles') === 'off' ? 'off' : 'live'; } catch { return 'live'; }
})();
export function plotForPair(ids) {
  if (MODE === 'off') return null;
  return PAIR_PLOTS[ids.join(',')] || null;
}

function load(plot, fresh) {
  let item = requests.get(plot);
  if (fresh || !item || Date.now() - item.at > MEMORY_MS) {
    item = {at: Date.now()};
    item.promise = fetch(`/api/plot-profile?plot=${encodeURIComponent(plot)}`, {headers: {accept: 'application/json'}})
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
      .catch(error => { if (requests.get(plot) === item) requests.delete(plot); throw error; });
    requests.set(plot, item);
  }
  return item.promise;
}

/* One profile as an SVG: hardness bars (left) and temperature (right) on a shared height axis. */
function drawProfile({layers, temps, tests, hsMax, aria, observed, bykFlags = false, padTop = 0}) {
  const css = getComputedStyle(document.documentElement);
  const muted = css.getPropertyValue('--color-text-muted').trim() || '#666';
  const grid = css.getPropertyValue('--color-divider').trim() || css.getPropertyValue('--color-border').trim() || '#ddd';
  const ink = css.getPropertyValue('--color-text').trim() || '#222';
  // padTop lines the plot area up with the AWSOME panels beside it (their hardness labels sit on top).
  const W = 400, H = 340 + padTop, m = {l: 40, r: 8, t: 10 + padTop, b: 32};
  const tempW = 92, gap = 14, hw = W - m.l - m.r - tempW - gap;
  const svg = sv('svg', {viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': aria, class: 'plot-profile-svg'});
  const yMax = hsMax > 0 ? hsMax : 100;
  const y = cm => m.t + (H - m.t - m.b) * (1 - cm / yMax);
  const x0 = m.l + hw; // fist side on the right, harder to the left
  const xh = h => x0 - hw * Math.max(0, Math.min(6, h)) / 6;
  const tick = (x, yy, text, anchor = 'middle') => sv('text', {x, y: yy, 'text-anchor': anchor, fill: muted, 'font-size': 10}, text);
  const line = (x1, x2, y1, y2, stroke = grid, width = 0.7) => sv('line', {x1, x2, y1, y2, stroke, 'stroke-width': width});
  const step = yMax > 250 ? 50 : yMax > 120 ? 25 : yMax > 40 ? 20 : 10;
  for (let v = 0; v <= yMax; v += step) {
    svg.append(line(m.l, x0, y(v), y(v)), tick(m.l - 5, y(v) + 3.5, String(v), 'end'));
  }
  for (let i = 1; i <= 6; i++) svg.append(line(xh(i), xh(i), m.t, H - m.b), tick(xh(i), H - m.b + 12, HARDNESS[i]));
  svg.append(line(m.l, x0, y(0), y(0), muted, 1));
  svg.append(tick(m.l + hw / 2, H - 4, 'hand hardness'));
  svg.append(sv('text', {x: 10, y: m.t, transform: `rotate(-90 10 ${m.t})`, 'text-anchor': 'end', fill: muted, 'font-size': 10}, 'height (cm)'));
  for (const L of layers) {
    const [top, bot, g, h, rho, T, w, f] = L;
    const yt = y(Math.min(top, yMax)), yb = y(Math.max(0, bot));
    const hh = Math.max(0.6, yb - yt - (yb - yt > 3 ? 1 : 0));
    const xl = xh(Number.isFinite(h) ? h : 1), wd = Math.max(1, x0 - xl), r = Math.min(3, hh / 2, wd / 2);
    const path = sv('path', {d: `M${x0},${yt} H${xl + r} Q${xl},${yt} ${xl},${yt + r} V${yt + hh - r} Q${xl},${yt + hh} ${xl + r},${yt + hh} H${x0} Z`,
      fill: grainColor(g), 'fill-opacity': Number.isFinite(h) ? 0.95 : 0.45, stroke: f & 2 ? ink : GRAIN_EDGE, 'stroke-width': f & 2 ? 1.4 : 0.6});
    const tip = [`${top}–${bot} cm`, grainName(g), `hardness ${hardnessLabel(h)}`];
    if (Number.isFinite(rho)) tip.push(`${rho} kg/m³`);
    if (!observed && Number.isFinite(T)) tip.push(`${T} °C`);
    if (!observed && w) tip.push(`${w}% liquid water`);
    if (f & 1) tip.push('melt-freeze crust');
    if (f & 2) tip.push(bykFlags ? 'weak layer the BYK model rates structurally unstable' : 'candidate weak layer (grain-form flag, not stability)');
    path.append(sv('title', {}, tip.join(' · ')));
    svg.append(path);
  }
  for (const t of tests || []) {
    const ty = y(t.height_cm), g = sv('g', {});
    g.append(line(x0 - 3, x0 + 7, ty, ty, ink, 2));
    g.append(sv('title', {}, `${[t.result || t.type, t.fracture_character].filter(Boolean).join(' ') || 'test'} at ${t.height_cm} cm`));
    svg.append(g);
  }
  // Temperature in its own panel (0 °C on the right), so there is no dual axis over the bars.
  const tx0 = x0 + gap, list = temps.filter(p => p[0] <= yMax + 1);
  const tmin = Math.min(-10, Math.floor(Math.min(0, ...list.map(p => p[1])) / 5) * 5);
  const xt = T => tx0 + tempW * (1 - Math.min(0, Math.max(tmin, T)) / tmin);
  for (let v = 0; v >= tmin; v -= tmin <= -20 ? 10 : 5) svg.append(line(xt(v), xt(v), m.t, H - m.b), tick(xt(v), H - m.b + 12, String(v)));
  svg.append(line(tx0, tx0 + tempW, y(0), y(0), muted, 1));
  svg.append(tick(tx0 + tempW / 2, H - 4, 'temp (°C)'));
  if (list.length > 1) {
    const pts = list.slice().sort((a, b) => a[0] - b[0]).map(p => `${xt(p[1]).toFixed(1)},${y(p[0]).toFixed(1)}`).join(' ');
    svg.append(sv('polyline', {points: pts, fill: 'none', stroke: TEMP_COLOR, 'stroke-width': 2, 'stroke-linejoin': 'round'}));
  }
  if (observed) for (const p of list) svg.append(sv('circle', {cx: xt(p[1]), cy: y(p[0]), r: 3, fill: TEMP_COLOR}));
  if (!list.length) svg.append(tick(tx0 + tempW / 2, m.t + 14, 'no temps'));
  return svg;
}

function figure(title, meta, svg, kind) {
  const fig = element('figure', 'plot-profile-fig');
  const cap = element('figcaption');
  cap.append(element('strong', '', title), dataKindTag(kind), document.createTextNode(` · ${meta}`));
  fig.append(cap, svg);
  return fig;
}

function draw(box, data, plot, sharedMax) {
  box.replaceChildren();
  const byk = data.source === 'byk';
  const head = element('div', 'plot-profile-head');
  head.append(element('strong', '', byk ? `${data.name} modelled snowpack` : `${data.name} study plot snowpack`));
  const elev = Number.isFinite(data.elevation) ? ` · ${data.elevation} m` : '';
  head.append(document.createTextNode(`${elev} · ${byk ? 'flat field, from the BYK Snowpack Model' : 'from the Banff Snowpack site'} · `));
  const link = element('a', '', byk ? 'open in BYK model' : 'open full season');
  link.href = data.url; link.target = '_blank'; link.rel = 'noopener';
  head.append(link);
  box.append(head);
  const sim = data.sim, pit = data.pit;
  const showPit = pit && pit.layers.length && pitIsCurrent(pit);
  const shared = sharedMax > 0;
  const hsMax = shared ? sharedMax : Math.ceil(profileTop(data) * 1.08 / 10) * 10;
  const padTop = shared ? 16 : 0;
  const figs = element('div', 'plot-profile-figs');
  // Which model is drawn: the site's main model by name, or standard SNOWPACK when its file is missing.
  const model = byk ? null : data.model;
  const title = model ? `Modelled: ${model.name}` : 'Modelled';
  const sub = model ? (model.kind === 'main' ? 'main model · ' : 'main model unavailable · ') : '';
  if (sim && sim.layers.length) {
    figs.append(figure(title, `${sub}${clock.format(sim.t)} MT · HS ${Math.round(sim.hs ?? sim.layers[0][0])} cm`, drawProfile({
      layers: sim.layers, temps: simTemps(sim.layers), hsMax, observed: false, bykFlags: byk, padTop,
      aria: `Modelled snow profile at ${data.name}${byk ? '' : ' study plot'}, ${clock.format(sim.t)} MT: ${sim.layers.length} layers, ${Math.round(sim.hs ?? sim.layers[0][0])} cm deep.`
    }), 'interp'));
  } else {
    figs.append(element('p', 'plot-profile-empty', sim ? `Modelled: no snow on the ground at ${clock.format(sim.t)} MT.` : 'Modelled: no profile published yet this season.'));
  }
  if (showPit) {
    figs.append(figure('Observed pit', `${clock.format(pit.t)} MT (${age(pit.t)})${pit.hs ? ` · HS ${pit.hs} cm` : ''}`, drawProfile({
      layers: pit.layers, temps: pit.temps, tests: pit.tests, hsMax, observed: true, padTop,
      aria: `Observed snow profile at ${data.name} study plot, ${clock.format(pit.t)} MT: ${pit.layers.length} layers.`
    }), 'raw'));
  }
  box.append(figs);
  const drawn = figs.querySelector('svg') !== null;
  const key = element('div', 'plot-profile-key');
  for (const g of KEY_GRAINS) {
    const item = element('span'), sw = element('i');
    sw.style.background = grainColor(g);
    sw.setAttribute('aria-hidden', 'true');
    item.append(sw, document.createTextNode(`${g} ${GRAIN[g][1].toLowerCase()}`));
    key.append(item);
  }
  // Beside the AWSOME panels each model carries its own legend underneath it.
  const modelFig = figs.querySelector('.plot-profile-fig');
  if (drawn && shared && modelFig) modelFig.append(key);
  else if (drawn) box.append(key);
  const notes = drawn ? [byk
    ? 'Bars = hand hardness by layer, coloured by grain form; outlined bars are weak layers the BYK model rates structurally unstable. Hover a layer for details.'
    : 'Bars = hand hardness by layer, coloured by grain form; outlined bars are candidate weak layers (grain-form flag, not stability). Hover a layer for details.'] : [];
  if (byk) {
    if (data.drivers) notes.push(data.drivers);
    notes.push('No study plot or observed pits at this station.');
  } else if (showPit) {
    if (pit.source === 'transcribed') notes.push('The pit was transcribed from a scanned profile.');
    const s = pit.score;
    if (s && (s.grainAgreement !== null || s.hardnessMae !== null)) {
      const parts = [];
      if (s.grainAgreement !== null) parts.push(`grain class agrees over ${Math.round(s.grainAgreement * 100)}% of the depth`);
      if (s.hardnessMae !== null) parts.push(`hardness differs by ${s.hardnessMae.toFixed(1)} steps on average`);
      if (s.hsDiff !== null) parts.push(`modelled HS is ${Math.abs(Math.round(s.hsDiff))} cm ${s.hsDiff >= 0 ? 'deeper' : 'shallower'}`);
      notes.push(`${model ? model.name : 'Model'} vs pit: ${parts.join(', ')}.`);
    }
  } else if (pit && pit.t) {
    notes.push(`No pit in the last ${PIT_MAX_AGE_DAYS} days; the latest observed was ${day.format(pit.t)}.`);
  } else {
    notes.push(`No observed pit published yet for the ${data.season || 'current'} season.`);
  }
  if (data.stale) notes.push(`The ${byk ? 'BYK Snowpack Model' : 'Banff Snowpack site'} did not answer; showing the last copy read.`);
  notes.push(data.label || 'Experimental snowpack-structure simulation, not an avalanche forecast.');
  const noteEl = element('p', 'plot-profile-note', notes.join(' '));
  box.append(noteEl);
  // Today's AWSOME stability snapshot fills the space beside the modelled profile.
  appendAwsome(figs, plot, noteEl, sharedMax);
  // Forecaster feedback, for the study plots: the Banff Snowpack model and, where drawn, AWSOME.
  if (!byk && sim) box.append(feedbackBox(data, {pitShown: Boolean(showPit), awsome: awsomeShown(plot) ? () => loadAwsome(plot) : null}));
}

/* Deepest snow in a plot answer (cm): the modelled HS and, when it is drawn, the observed pit. */
function profileTop(data) {
  const sim = data?.sim, pit = data?.pit;
  const showPit = pit && pit.layers.length && pitIsCurrent(pit);
  return Math.max(20, sim?.hs || sim?.layers?.[0]?.[0] || 0, showPit ? pit.hs || pit.layers[0]?.[0] || 0 : 0);
}
/* One height scale for the three AWSOME study plots (Bow Summit, Simpson, Sunshine): both models, every
   site, so all their profiles compare by eye. Sites that fail to load are left out. */
async function sharedHeight() {
  const plots = Object.keys(AWSOME_POINTS);
  const got = await Promise.allSettled([...plots.map(p => load(p).then(profileTop)), ...plots.map(p => loadAwsome(p).then(awsomeTop))]);
  return sharedScale(got.map(r => (r.status === 'fulfilled' ? r.value : 0)));
}

/* Loads and draws the plot profile into `box`. `isCurrent` lets the caller drop a late answer. */
export async function renderPlotProfile(box, plot, {fresh = false, isCurrent = () => true} = {}) {
  box.hidden = false;
  box.setAttribute('aria-busy', 'true');
  box.replaceChildren(element('p', 'plot-profile-note', 'Loading modelled snowpack…'));
  try {
    const data = await load(plot, fresh);
    const sharedMax = Object.hasOwn(AWSOME_POINTS, plot) ? await sharedHeight().catch(() => null) : null;
    if (!isCurrent()) return;
    draw(box, data, plot, sharedMax);
  } catch (error) {
    if (!isCurrent()) return;
    box.replaceChildren(element('p', 'plot-profile-note', 'Modelled snowpack unavailable right now.'));
  } finally {
    box.setAttribute('aria-busy', 'false');
  }
}
