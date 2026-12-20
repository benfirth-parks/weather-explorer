/* Hourly data table for the long-term tool, newest hour first. Column text colours follow the
   Power BI tables (columnFormatting.fontColor); columns without one stay in the page's text colour. */
import { SERIES } from "./lt-colours.js";

export const COLUMNS = {
  tempLow:      { label: "Temp low",   unit: "°C" },
  tempHigh:     { label: "Temp high",  unit: "°C" },
  tempAvg:      { label: "Temp avg",   unit: "°C" },
  tempAvg2:     { label: "Temp valley", unit: "°C", color: "tempAvg2" },
  tempUp:       { label: "Temp high stn", unit: "°C" },
  tempLo:       { label: "Temp low stn", unit: "°C" },
  rh:           { label: "RH",         unit: "%" },
  wspd:         { label: "Wspd",       unit: "km/h" },
  dir:          { label: "Dir",        unit: "°", color: "wspd" },
  mxSpd:        { label: "Mx spd",     unit: "km/h" },
  mxDir:        { label: "Mx dir",     unit: "°", color: "mxSpd" },
  hs:           { label: "HS",         unit: "cm" },
  hsRaw:        { label: "HS raw",     unit: "cm", plain: true },
  hs2:          { label: "HS_2",       unit: "cm" },
  hsAlt:        { label: "HS dup",     unit: "cm" },
  dHs1:         { label: "ΔHS 1 h",    unit: "cm" },
  dHs24:        { label: "ΔHS 24 h",   unit: "cm" },
  hnFiltered:   { label: "HN filt",    unit: "cm" },
  hn24Filtered: { label: "HN24 filt",  unit: "cm" },
  h2o1:         { label: "H2O 1 h",    unit: "mm" },
  h2o24:        { label: "H2O 24 h",   unit: "mm" },
  h2oTotal:     { label: "H2O total",  unit: "mm", plain: true },
  sw:           { label: "Snow scale", unit: "mm" }
};

const fmt = (v) => (v == null ? "" : Number.isInteger(v) ? String(v) : v.toFixed(1));

const PAGE_ROWS = 500;

/* CSV of the rows (oldest first), times on the site clock. */
export function toCsv(rows, keys, resolution = 1, labels = {}) {
  const daily = resolution >= 24;
  const head = [daily ? "day_mt" : "time_mt", ...keys.map((k) => `${labels[k] || COLUMNS[k].label} (${COLUMNS[k].unit})`)];
  const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [head.map(q).join(",")];
  for (const r of rows) {
    const t = new Date(r.t + window.siteTime.OFFSET_MIN * 60000).toISOString().replace("T", " ").slice(0, daily ? 10 : 16);
    lines.push([t, ...keys.map((k) => (r[k] == null ? "" : String(r[k])))].join(","));
  }
  return lines.join("\n") + "\n";
}

/* Shows the newest PAGE_ROWS rows; "Show all" adds the rest (a year of hours is ~8,800 rows). */
/* labels: per-key header text in place of COLUMNS[k].label (station names). */
export function renderTable(host, rows, keys, resolution = 1, limit = PAGE_ROWS, labels = {}) {
  const daily = resolution >= 24;
  host.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "lt-table-wrap";
  const table = document.createElement("table");
  table.className = "lt-table";
  const head = table.createTHead().insertRow();
  const th0 = document.createElement("th"); th0.textContent = daily ? "Day (MT)" : "Time (MT)"; head.appendChild(th0);
  const colours = keys.map((k) => {
    const c = COLUMNS[k];
    const th = document.createElement("th");
    th.innerHTML = "";
    th.append(document.createTextNode(labels[k] || c.label), document.createElement("br"));
    const u = document.createElement("span"); u.className = "lt-unit"; u.textContent = c.unit; th.appendChild(u);
    head.appendChild(th);
    return c.plain ? null : (SERIES[c.color || k]?.color || null);
  });
  const body = table.createTBody();
  const frag = document.createDocumentFragment();
  const stop = Math.max(0, rows.length - limit);
  for (let i = rows.length - 1; i >= stop; i--) {
    const r = rows[i];
    const tr = document.createElement("tr");
    const td0 = document.createElement("td");
    td0.textContent = daily
      ? window.siteTime.format(r.t, { year: "numeric", month: "short", day: "numeric" })
      : window.siteTime.format(r.t, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    tr.appendChild(td0);
    keys.forEach((k, j) => {
      const td = document.createElement("td");
      td.textContent = fmt(r[k]);
      if (colours[j]) td.style.color = colours[j];
      tr.appendChild(td);
    });
    if (r.errorHs) tr.classList.add("lt-row-hs-error");
    frag.appendChild(tr);
  }
  body.appendChild(frag);
  wrap.appendChild(table);
  const note = document.createElement("div");
  note.className = "lt-table-note";
  note.textContent = daily
    ? `${rows.length} days (daily means; HN and H2O are daily sums), newest first. Zoom to a year or less for hourly rows.`
    : `${rows.length} hours, newest first. Rows in grey italics have no valid HS (HS error).`;
  const mxNote = keys.includes("mxDir") && rows.some((r) => r.mxDirFromAvg) ? " Mx dir is the direction recorded in the hour of the maximum gust: these stations send no separate gust direction." : "";
  note.textContent += mxNote;
  host.append(note, wrap);
  if (stop > 0) {
    const more = document.createElement("button");
    more.type = "button"; more.className = "btn btn-ghost lt-more";
    more.textContent = `Show all ${rows.length.toLocaleString("en-CA")} rows (newest ${limit} shown)`;
    more.addEventListener("click", () => renderTable(host, rows, keys, resolution, Infinity, labels));
    host.appendChild(more);
  }
}
