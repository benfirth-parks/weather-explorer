/* Long-term tool charts. Chart.js 4 with the site's date adapter (site-time.js puts ticks on the
   site clock). Every y scale sits on the right, as on the main page. */
import { SERIES, AXIS_GOLD, STATION_COLOURS, STATION_NAMES } from "./lt-colours.js";

let chart = null;
const FONT = { family: "'Work Sans', sans-serif", size: 11 };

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

function panel(host, title, sub) {
  host.innerHTML = `<div class="lt-panel"><h2></h2><div class="lt-sub"></div><div class="lt-chart"><canvas></canvas></div><div class="lt-legend"></div></div>`;
  host.querySelector("h2").textContent = title;
  host.querySelector(".lt-sub").textContent = sub;
  return { canvas: host.querySelector("canvas"), legend: host.querySelector(".lt-legend") };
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

/* Power BI "Season TimeGraph": snow on the primary (cm) axis; temperature, wind and water on the
   secondary axis, with gold labels as in the report. HS error hours are marked along the top. */
export function renderSeasonTimeGraph(host, data, pair) {
  const rows = data.rows;
  const hsName = STATION_NAMES[pair.primary] || pair.primary;
  /* HS_2 is drawn only when the window has some: the upper stations send no depth to the archive today. */
  const hasHs2 = !!pair.hs2 && rows.some((r) => r.hs2 != null);
  const hs2Name = hasHs2 ? STATION_NAMES[pair.hs2] || pair.hs2 : null;
  const { canvas, legend } = panel(host,
    `Season Time Graph · ${data.name}`,
    `Temperatures, wind, HS and 24 h change, H2O 1 h and 24 h totals, filtered new snow · hourly · HS from ${hsName}${hs2Name ? `, HS_2 from ${hs2Name}` : ""}`);
  const c = themeColours();
  const errorPts = rows.map((r) => ({ x: r.t, y: r.errorHs ? 1 : null }));
  const datasets = [
    line(`HS ${hsName} (cm)`, STATION_COLOURS[pair.primary] || "#3daaa0", pts(rows, "hs"), "ySnow", { borderWidth: 2.6 }),
    ...(hasHs2 ? [line(`HS_2 ${hs2Name} (cm)`, STATION_COLOURS[pair.hs2] || "#d19100", pts(rows, "hs2"), "ySnow", { borderWidth: 2.2 })] : []),
    line(SERIES.dHs24.label, SERIES.dHs24.color, pts(rows, "dHs24"), "ySnow"),
    line(SERIES.hnFiltered.label, SERIES.hnFiltered.color, pts(rows, "hnFiltered"), "ySnow"),
    line(SERIES.hn24Filtered.label, SERIES.hn24Filtered.color, pts(rows, "hn24Filtered"), "ySnow", { borderDash: [5, 3] }),
    line(SERIES.tempHigh.label, SERIES.tempHigh.color, pts(rows, "tempHigh"), "yOther"),
    line(SERIES.tempLow.label, SERIES.tempLow.color, pts(rows, "tempLow"), "yOther"),
    line(SERIES.wspd.label, SERIES.wspd.color, pts(rows, "wspd"), "yOther"),
    line(SERIES.mxSpd.label, SERIES.mxSpd.color, pts(rows, "mxSpd"), "yOther"),
    line(SERIES.h2o1.label, SERIES.h2o1.color, pts(rows, "h2o1"), "yOther"),
    line(SERIES.h2o24.label, SERIES.h2o24.color, rows.map((r) => ({ x: r.t, y: r.h2o24 || null })), "yOther", { showLine: false, pointRadius: 4, pointStyle: "rectRot" }),
    line(SERIES.errorHs.label, SERIES.errorHs.color, errorPts, "yFlag", { showLine: false, pointRadius: 2, pointStyle: "rect" })
  ];
  if (chart) chart.destroy();
  const span = rows.length ? rows[rows.length - 1].t - rows[0].t : 0;
  chart = new Chart(canvas, {
    type: "line",
    data: { datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, normalized: true, parsing: true,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item) => item.raw && item.raw.y != null && item.dataset.yAxisID !== "yFlag",
          callbacks: { title: (items) => items.length ? window.siteTime.format(items[0].parsed.x, { dateStyle: "medium", timeStyle: "short", hour12: false }) + " MT" : "" }
        }
      },
      scales: {
        x: { type: "time", min: rows[0]?.t, max: rows[rows.length - 1]?.t, time: { unit: timeUnit(span) }, ticks: { color: c.text, font: FONT }, grid: { color: c.grid } },
        ySnow: { position: "right", display: "auto", title: { display: true, text: "cm", color: c.text, font: FONT }, ticks: { color: c.text, font: FONT }, grid: { color: c.grid } },
        yOther: { position: "right", display: "auto", title: { display: true, text: "°C · km/h · mm", color: AXIS_GOLD, font: FONT }, ticks: { color: AXIS_GOLD, font: FONT }, grid: { drawOnChartArea: false } },
        yFlag: { display: false, min: 0, max: 1.04 }
      }
    }
  });
  drawLegend(legend, chart, "lt-season-timegraph", [SERIES.hn24Filtered.label]);
}
