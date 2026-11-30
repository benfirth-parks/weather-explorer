/* Study-plot snow profiles from the Banff Snowpack site (https://banff-snowpack.netlify.app).
   Pure helpers shared by the /api/plot-profile function and the paired-pane profile panel.

   That site publishes, per study plot and season, data/<plot>/<season>.json with
     nowcast: simulated SNOWPACK profiles every 6 h, {t, hs, swe, L}, where each L row is
              [top_cm, bottom_cm, grain_form, hardness_index, density, temp_c, lwc_pct, flags]
              (flags bit 1 = melt-freeze crust, bit 2 = candidate weak layer)
     pits:    observed profiles, {id, t, hs, L, tests, temps, source, nowcast}, where each L row is
              [top_cm, bottom_cm, grain_form, hardness_index, density] and temps is [[height_cm, temp_c]]
   Heights are above ground; times are UTC "YYYY-MM-DDTHH" (nowcast) or "YYYY-MM-DDTHH:MM" (pits).
   Since 2026-11-22 the site's main simulated snowpack is an evolved lab model (Carver Daniels, no SNOWPACK).
   Its runs are in a second file, data/<plot>/<season>_main.json, named by the season's `main` key in sites.json:
     {label, site, season, main: {id, name, label, run_id, nowcast (same layout as above),
                                  pits: [{id, hs_diff_cm, grain_class_agreement, hardness_mae_index, ...}]}}
   The pane draws the main model when that file has a profile, otherwise standard SNOWPACK, and says which.
   Hand hardness index: F=1, 4F=2, 1F=3, P=4, K=5, I=6 (fractional = in between). */

export const SNOWPACK_SITE = 'https://banff-snowpack.netlify.app';
/* The BYK Snowpack Model (banff-snowpack-model.netlify.app) runs hourly at every FTS station. It fills in
   where the Banff Snowpack site has no study plot. GET /api/point?id=<fts id> returns
     {id, season, days: [{t, date, A, W, hs, ...}], forecast: {now: {t, A, W, hs, ...}, days} | null}
   t is hours since the epoch (UTC). A, W and hs are per aspect [flat, N, E, S, W]; A[aspect] packs each layer,
   top down, as 6 numbers: depth of its top below the surface (mm), grain class (BYK_CLASSES index),
   hand hardness x10 (F=1 .. I=6, as above), temperature x10 (C), grain size x10 (mm), density (kg/m3).
   W[aspect] lists weak layers as [depth_cm, class, burial_hour, p_percent, lemons]. */
export const BYK_SITE = 'https://banff-snowpack-model.netlify.app';
export const BYK_CLASSES = ['PP', 'DF', 'RG', 'FCxr', 'FC', 'DH', 'SH', 'MF', 'MFcr'];
/* A BYK weak layer at or above this structural-instability index is outlined, as the BYK site labels it. */
export const BYK_WEAK_MIN = 50;
/* Stations without a study plot that show the BYK model's flat-field run instead. */
export const BYK_POINTS = {
  bosworth_lower: {id: 'fts-boslo', name: 'Bosworth Lower', elevation: 2210,
    drivers: 'Driven by the Bosworth stations: Bosworth Lower temperature, humidity and snow depth (snowfall is added when its depth sensor rises), and Bosworth Upper ridge wind; cloud and radiation come from the weather model.'},
  stanley_lower: {id: 'fts-stanley', name: 'Stanley Lower', elevation: 1930,
    drivers: 'Driven by the Stanley Lower and Whymper stations: Stanley Lower temperature, humidity and snow depth (snowfall is added when its depth sensor rises), and Whymper ridge wind; cloud and radiation come from the weather model.'}
};
/* The four plots the Banff Snowpack site runs. Parker Ridge (Jasper, plot in the trees at 2010 m) joined the site
   on 2026-11-22; its model is driven by Big Bend and Tangle Ridge, the two stations its pane pairs. */
export const PLOTS = {
  bow_summit: 'Bow Summit',
  simpson: 'Simpson',
  goats_eye: "Goat's Eye",
  parker_ridge: 'Parker Ridge'
};
/* Paired panes whose stations sit at or beside a study plot. Pairs not listed get no profile
   rather than a distant plot. */
export const PAIR_PLOTS = {
  'fts-vulture,fts-bowsummit': 'bow_summit',
  'fts-simpup,fts-simplo': 'simpson',
  'fts-lookout,fts-sunshine': 'goats_eye',
  'fts-tangleridge,fts-bigbend': 'parker_ridge',
  'fts-bosup,fts-boslo': 'bosworth_lower',
  'fts-whymper,fts-stanley': 'stanley_lower'
};
/* An observed pit older than this is reported but not drawn. */
export const PIT_MAX_AGE_DAYS = 14;
export const HARDNESS = ['', 'F', '4F', '1F', 'P', 'K', 'I'];
const DAY = 86400000;

/* "2026-10-07T12" or "2026-10-07T12:30" (UTC) -> epoch ms; null if unreadable. */
export function utcTime(t) {
  if (typeof t !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})(?::(\d{2}))?/.exec(t);
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}:${m[3] || '00'}:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

/* sites.json -> {site, season} for the plot: the live season if there is one, else the newest. */
export function currentSeason(sites, plot) {
  const site = (sites?.sites || []).find(s => s.id === plot);
  if (!site || !Array.isArray(site.seasons) || !site.seasons.length) return null;
  const sorted = [...site.seasons].sort((a, b) => String(a.season).localeCompare(String(b.season)));
  const season = sorted.filter(s => s.live).at(-1) || sorted.at(-1);
  return season?.file ? {site, season} : null;
}

function latestBy(items, key) {
  let best = null, bestT = -Infinity;
  for (const item of items || []) {
    const t = utcTime(item?.[key]);
    if (t !== null && t >= bestT) { best = item; bestT = t; }
  }
  return best;
}
const rows = L => (Array.isArray(L) ? L : []).filter(r => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]));

/* One plot-season file -> the compact record the pane draws: the latest simulated profile and the
   latest observed pit (with its agreement score against the simulation, when the site computed one). */
export function summarisePlot(plot, siteMeta, data, main = null) {
  const run = main?.main;
  const useMain = Array.isArray(run?.nowcast) && run.nowcast.length > 0;
  const sim = latestBy(useMain ? run.nowcast : data?.nowcast, 't');
  const pit = latestBy(data?.pits, 't');
  // The pit score must be against the model drawn: the main model's own score at that pit, else none.
  const score = !pit ? null : useMain ? (run.pits || []).find(p => p && p.id === pit.id) || null : pit.nowcast;
  return {
    plot,
    name: siteMeta?.name || PLOTS[plot] || plot,
    lat: siteMeta?.lat ?? null, lon: siteMeta?.lon ?? null, elevation: siteMeta?.elevation_m ?? siteMeta?.elevation ?? null,
    season: data?.season ?? null,
    mode: data?.mode ?? null,
    label: (useMain ? run.label : data?.label) ?? null,
    model: useMain
      ? {kind: 'main', id: run.id ?? null, name: run.name || 'Main model', runId: run.run_id ?? null}
      : {kind: 'standard', id: 'snowpack', name: 'Standard SNOWPACK', runId: null},
    live: data?.live ? {generated: data.live.generated_utc ?? null, weatherThrough: data.live.weather_through ?? null} : null,
    sim: sim ? {t: utcTime(sim.t), hs: sim.hs ?? null, layers: rows(sim.L).map(r => r.slice(0, 8))} : null,
    pit: pit ? {
      id: pit.id ?? null, t: utcTime(pit.t), hs: pit.hs ?? null, source: pit.source ?? null,
      layers: rows(pit.L).map(r => r.slice(0, 5)),
      tests: (pit.tests || []).filter(x => x && Number.isFinite(x.height_cm)),
      temps: (pit.temps || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])),
      score: score && 'boundary_f1' in score ? {
        hsDiff: score.hs_diff_cm ?? null, grainAgreement: score.grain_class_agreement ?? null,
        hardnessMae: score.hardness_mae_index ?? null
      } : null
    } : null,
    url: `${SNOWPACK_SITE}/?site=${encodeURIComponent(plot)}`
  };
}

/* One BYK packed profile (flat field) -> rows in the Banff Snowpack layout, heights above ground:
   [top_cm, bottom_cm, grain_form, hardness_index, density, temp_c, lwc_pct (not given: null), flags]. */
export function decodeByk(snap) {
  const a = Array.isArray(snap?.A?.[0]) ? snap.A[0] : [];
  const hs = Number(snap?.hs?.[0]) || 0;
  const n = Math.floor(a.length / 6);
  const weak = (snap?.W?.[0] || []).filter(w => Array.isArray(w) && w[3] >= BYK_WEAK_MIN).map(w => w[0]);
  const out = [];
  for (let j = 0; j < n; j++) {
    const dTop = a[6 * j] / 10, dBot = j + 1 < n ? a[6 * (j + 1)] / 10 : hs;
    const top = Math.round(Math.max(0, hs - dTop) * 10) / 10, bottom = Math.round(Math.max(0, hs - Math.max(dBot, dTop)) * 10) / 10;
    if (!(top > bottom)) continue;
    const g = BYK_CLASSES[a[6 * j + 1]] || null;
    let flags = g === 'MFcr' ? 1 : 0;
    if (weak.some(d => d >= dTop - 0.5 && d <= Math.max(dBot, dTop) + 0.5)) flags |= 2;
    out.push([top, bottom, g, a[6 * j + 2] / 10, Number.isFinite(a[6 * j + 5]) ? a[6 * j + 5] : null, a[6 * j + 3] / 10, null, flags]);
  }
  return out;
}

/* A BYK /api/point answer -> the same compact record as summarisePlot, with the newest analysed state
   (forecast.now, else the last analysed day) as the simulated profile and no observed pit. */
export function summariseByk(plot, data) {
  const meta = BYK_POINTS[plot] || {};
  const last = (data?.days || []).filter(d => Number.isFinite(d?.t)).sort((a, b) => a.t - b.t).at(-1) || null;
  const now = data?.forecast?.now;
  const snap = now && Number.isFinite(now.t) && (!last || now.t >= last.t) ? now : last;
  return {
    plot, source: 'byk', drivers: meta.drivers || null,
    name: meta.name || plot,
    lat: null, lon: null, elevation: meta.elevation ?? null,
    season: data?.season ?? null,
    mode: 'live', live: null,
    label: 'Unverified BYK Snowpack Model simulation (flat field at the station), not an avalanche forecast or danger rating.',
    sim: snap ? {t: snap.t * 3600000, hs: Number(snap.hs?.[0]) || 0, layers: decodeByk(snap)} : null,
    pit: null,
    url: `${BYK_SITE}/?point=${encodeURIComponent(meta.id || '')}`
  };
}

/* Simulated layer temperatures as a [height_cm, temp_c] trace: one point per layer mid-height. */
export function simTemps(layers) {
  return rows(layers).filter(r => Number.isFinite(r[5])).map(r => [(r[0] + r[1]) / 2, r[5]]);
}
export function hardnessLabel(h) {
  if (!Number.isFinite(h)) return '–';
  const lo = Math.floor(h), hi = Math.ceil(h);
  if (lo === hi || h - lo < 0.25) return HARDNESS[Math.max(1, Math.min(6, lo))];
  if (hi - h < 0.25) return HARDNESS[Math.max(1, Math.min(6, hi))];
  return `${HARDNESS[Math.max(1, lo)]}-${HARDNESS[Math.min(6, hi)]}`;
}
export function ageDays(t, now = Date.now()) { return t === null || t === undefined ? null : (now - t) / DAY; }
export function pitIsCurrent(pit, now = Date.now()) {
  const age = ageDays(pit?.t, now);
  return age !== null && age >= -1 && age <= PIT_MAX_AGE_DAYS;
}
