/* Wind-direction arrows on wind-speed line charts, shared by the main page (index.html) and the
   long-term tool (/long-term/). Classic script: sets window.WindArrows. Load before the page script.

   A dataset opts in with points { x, y, dir, arrow: true } and an optional arrowColor; each such
   point gets an arrow a few pixels above the line, pointing the way the wind blows toward
   (reported direction + 180°).

   WindArrows.plugin                    the Chart.js plugin (plugins: [WindArrows.plugin])
   WindArrows.stepHours(spanHours)      4 h up to 7 days, 12 h up to 30 days, 24 h beyond
   WindArrows.isArrowTime(ms, step)     whether an hourly time gets an arrow (MST hours 0, step, ...) */
(function () {
  const cache = {};
  function image(color) {
    if (cache[color]) return cache[color];
    const size = 16, cv = document.createElement('canvas'); cv.width = size; cv.height = size;
    const g = cv.getContext('2d'); g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 1.8; g.lineCap = 'round';
    g.beginPath(); g.moveTo(8, 14); g.lineTo(8, 5); g.stroke();
    g.beginPath(); g.moveTo(8, 1); g.lineTo(12.5, 7); g.lineTo(3.5, 7); g.closePath(); g.fill();
    cache[color] = cv; return cv;
  }
  /* Drawn a few pixels above each line (screen space, so the offset doesn't rotate with the arrow). */
  const OFFSET_PX = 11;
  const plugin = { id: 'windArrows', afterDatasetsDraw(chart) {
    const g = chart.ctx, area = chart.chartArea;
    g.save(); g.beginPath(); g.rect(area.left, area.top - OFFSET_PX - 8, area.right - area.left, area.bottom - area.top + OFFSET_PX + 8); g.clip();
    chart.data.datasets.forEach((ds, i) => {
      const meta = chart.getDatasetMeta(i); if (meta.hidden || !chart.isDatasetVisible(i)) return;
      const img = image(ds.arrowColor || ds.borderColor);
      meta.data.forEach((el, j) => {
        const p = ds.data[j]; if (!p || !p.arrow || p.dir == null || p.y == null) return;
        g.save(); g.translate(el.x, el.y - OFFSET_PX); g.rotate(((p.dir + 180) % 360) * Math.PI / 180);
        g.drawImage(img, -img.width / 2, -img.height / 2); g.restore();
      });
    });
    g.restore();
  } };
  function stepHours(spanHours) { return spanHours <= 168 ? 4 : spanHours <= 720 ? 12 : 24; }
  function isArrowTime(ms, step) { const mstHour = Math.floor((ms - 7 * 3600000) / 3600000); return ((mstHour % step) + step) % step === 0; }
  window.WindArrows = { plugin, stepHours, isArrowTime, image };
})();
