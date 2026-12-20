import {stormSnow, HST_LOOKBACK_H, STORM_GAP_H} from './hst.js';
import {HN_GAUGE_CHECK_IDS} from './pair-comparison-data.js';
import {rdpsFor} from './rdps.js';

/* Fills the HST cells of the 24 h station summary. HST needs more history than the table's 24 h
   window, so each station's last HST_LOOKBACK_H hours are fetched once and reused for 30 min. */
const host = window.weatherPairComparisonHost;
const cache = new Map();
const KEEP_MS = 30 * 60000;
const day = new Intl.DateTimeFormat('en-CA', {timeZone: window.siteTime?.ZONE || 'Etc/GMT+6', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
const ZONE_LABEL = window.siteTime?.LABEL || 'MT';

function records(id) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.promise;
  const item = {at: Date.now(), promise: host.fetchRecords(id, HST_LOOKBACK_H + 6)};
  item.promise.catch(() => { if (cache.get(id) === item) cache.delete(id); });
  cache.set(id, item);
  return item.promise;
}
function show(cell, r) {
  cell.replaceChildren();
  if (!r) { cell.textContent = '—'; cell.title = 'No snow-depth data'; return; }
  cell.append(document.createTextNode(`${r.partial && r.hst > 0 ? '≥' : ''}${r.hst.toFixed(1)} cm`));
  cell.title = r.hst === 0 ? (r.start ? `HS has not risen since the storm began, ${day.format(r.start)} ${ZONE_LABEL}` : `No storm: no new snow in the last ${STORM_GAP_H} h`)
    : `Peak HS rise since the storm began, ${r.start ? day.format(r.start) + ' ' + ZONE_LABEL : 'at the start of the data'} (new snow with no gap over ${STORM_GAP_H} h)`
      + (r.partial ? '. Some hours are missing or the storm began before the 10 days fetched, so this is a minimum.' : '');
}
function fill() {
  if (!host) return;
  for (const cell of document.querySelectorAll('[data-hst-id]')) {
    const id = cell.dataset.hstId;
    if (cell.dataset.hstDone === '1') continue;
    cell.dataset.hstDone = '1';
    cell.textContent = '…';
    /* The Japan page sets its own gauge-checked stations and has no RDPS forecast. */
    const gaugeIds = window.WX_HN_GAUGE_CHECK_IDS || HN_GAUGE_CHECK_IDS;
    const forecastFor = window.WX_NO_RDPS ? Promise.resolve(null) : rdpsFor(id);
    Promise.all([records(id), forecastFor]).then(([data, forecast]) => { if (cell.isConnected) show(cell, stormSnow(data, Date.now(), {gaugeCheck: gaugeIds.has(id), forecast})); })
      .catch(() => { if (cell.isConnected) { cell.textContent = '—'; cell.title = 'Archive unavailable'; } });
  }
}
window.fillHst = fill;
document.getElementById('refreshBtn')?.addEventListener('click', () => cache.clear());
fill();
