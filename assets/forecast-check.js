/* "Forecast against measured" panel under the 24h station summary: /api/forecast-check, by station,
   for the 24 hours to 07:00, with the last 7 days folded below. */
const host = document.getElementById('forecastCheckBody');
const DAY = 24 * 3600000;
const REASON = {offline: 'Gauge not reporting', gaps: 'Gauge has gaps', unavailable: 'No station data'};
const VERDICT = {above: 'More than forecast', below: 'Less than forecast', within: 'As forecast'};

const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const mm = (v) => (v === null ? '—' : String(v < 10 ? v : Math.round(v)));
const range = (r) => (!r ? '—' : mm(r.min) === mm(r.max) ? mm(r.min) : `${mm(r.min)} to ${mm(r.max)}`);
const dayName = (ms) => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Edmonton', weekday: 'short', month: 'short', day: 'numeric'}).format(new Date(ms));
const row = (tag, cells) => el('tr', {}, ...cells.map((c, i) => el(i ? tag : 'th', i ? {} : {scope: 'row'}, c)));
const head = (cells) => el('thead', {}, el('tr', {}, ...cells.map((c) => el('th', {scope: 'col'}, c))));
const wrap = (table) => el('div', {className: 'fc-scroll', tabIndex: 0}, table);

function latest(data) {
  const names = data.stations[0].days[0].models.map((m) => m.name);
  const rows = data.stations.map((s) => {
    const d = s.days[0];
    return row('td', [
      `${s.name}, ${s.elevation} m`,
      el('strong', {}, d.measured === null ? '—' : `${mm(d.measured)} mm`),
      el('strong', {}, d.range ? `${range(d.range)} mm` : '—'),
      d.reason ? REASON[d.reason] : VERDICT[d.verdict] || '—',
      ...d.models.map((m) => mm(m.mm)),
    ]);
  });
  return wrap(el('table', {className: 'hl-table fc-table'}, head(['Station', 'Measured', 'Forecast range', 'Result', ...names]), el('tbody', {}, ...rows)));
}

function week(data) {
  const rows = data.stations.map((s) => row('td', [s.name, ...s.days.map((d) => {
    const cell = el('div', {title: d.reason ? REASON[d.reason] : VERDICT[d.verdict] || ''});
    cell.append(el('strong', {}, d.reason ? '—' : mm(d.measured)), el('span', {className: 'fc-range'}, range(d.range)));
    return cell;
  })]));
  return el('details', {className: 'fc-week'}, el('summary', {}, 'Last 7 days'),
    wrap(el('table', {className: 'hl-table fc-table'}, head(['mm to 07:00', ...data.stations[0].days.map((d) => dayName(d.to))]), el('tbody', {}, ...rows))),
    el('p', {className: 'fc-note'}, 'Bold is measured, with the forecast range under it. A dash means the gauge had gaps or was not reporting.'));
}

async function load() {
  try {
    const res = await fetch('/api/forecast-check');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    host.replaceChildren(
      el('p', {className: 'fc-when'}, `24 hours to 07:00, ${dayName(data.end)}`),
      latest(data), week(data),
    );
  } catch (e) {
    console.warn('forecast check:', e);
    host.replaceChildren(el('p', {className: 'fc-note'}, 'Forecast comparison unavailable right now.'));
  }
}
if (host) {
  document.head.append(el('style', {textContent: `
.fc-scroll{overflow-x:auto}
.fc-table{width:100%;font-variant-numeric:tabular-nums}
.fc-table th,.fc-table td{white-space:nowrap}
.fc-table tbody th{text-transform:none;letter-spacing:0;color:inherit;font-weight:500;font-size:inherit;text-align:left;white-space:normal;min-width:7rem}
.fc-table tbody tr:last-child th{border-bottom:0}
.fc-when{margin:0 0 var(--space-2);font-weight:600;font-size:var(--text-sm)}
.fc-week{margin-top:var(--space-3)}
.fc-week summary{cursor:pointer;font-size:var(--text-sm);font-weight:600;padding:var(--space-2) 0}
.fc-range{display:block;color:var(--color-text-muted)}
.fc-note{margin:var(--space-2) 0 0;font-size:var(--text-xs);color:var(--color-text-muted)}`}));
  load();
}
