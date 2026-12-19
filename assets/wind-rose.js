/* Wind rose shared by the main page (index.html) and the long-term tool (/long-term/).
   Spokes show winds coming from each of 16 directions, stacked by CAA OGRS wind speed class.
   Classic script: sets window.WindRose. Load before the page script that uses it.

   WindRose.CLASSES                        the OGRS classes (code, label, max km/h, colours)
   WindRose.classFor(speed)                the class a speed falls in
   WindRose.count(records, dirKey, spdKey) {dirs, bins, counts} hours per direction and class
   WindRose.render(canvas, built, colors)  draws it, redrawing on resize; returns a cleanup function */
(function () {
  /* Wind speed classes per CAA OGRS 2016 (Observation Guidelines and Recording
     Standards for Weather, Snowpack and Avalanches), section 1.4.17 Wind speed.
     Calm 0 · Light 1-25 · Moderate 26-40 · Strong 41-60 · Extreme >60 km/h */
  const CLASSES = [
    {code:'C',label:'Calm (0)',            max:0,        color:'rgb(148,163,184)', border:'rgb(120,134,152)'},
    {code:'L',label:'Light (1–25)',        max:25,       color:'rgb(56,142,86)',   border:'rgb(31,110,60)'},
    {code:'M',label:'Moderate (26–40)',    max:40,       color:'rgb(240,180,50)',  border:'rgb(190,135,20)'},
    {code:'S',label:'Strong (41–60)',      max:60,       color:'rgb(200,60,140)',  border:'rgb(155,35,105)'},
    {code:'X',label:'Extreme (>60)',       max:Infinity, color:'rgb(178,34,52)',   border:'rgb(138,20,36)'}
  ];
  const DIRS = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];

  function classFor(speed) {
    if (!Number.isFinite(speed)) return null;
    return CLASSES.find(c => speed <= c.max) || CLASSES[CLASSES.length - 1];
  }

  function count(records, dirKey, spdKey) {
    const counts = DIRS.map(() => CLASSES.map(() => 0));
    (records || []).forEach(d => {
      const dir = d[dirKey], spd = d[spdKey];
      if (dir == null || spd == null) return;
      const idx = Math.floor((((dir % 360) + 11.25) % 360) / 22.5);
      const binIdx = CLASSES.findIndex(b => spd <= b.max);
      counts[idx][binIdx < 0 ? CLASSES.length - 1 : binIdx]++;
    });
    return { dirs: DIRS, bins: CLASSES, counts };
  }

  function render(canvas, built, c) {
    const container = canvas.parentElement;
    const total = built.counts.flat().reduce((a, b) => a + b, 0);

    function draw() {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const W = rect.width, H = rect.height;
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (!total) {
        ctx.fillStyle = c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = "12px 'Work Sans', sans-serif";
        ctx.fillText('No wind data', W / 2, H / 2);
        return;
      }
      const legendH = 44;
      const chartH = Math.max(60, H - legendH);
      const cx = W / 2, cy = chartH / 2;
      const R = Math.max(20, Math.min(W, chartH) / 2 - 24);

      // Find the maximum stacked total across all directions (radius = R at max stack)
      const dirTotals = built.dirs.map((_, di) => built.counts[di].reduce((a, b) => a + b, 0));
      const maxTotal = Math.max(1, ...dirTotals);

      // Grid rings
      const rings = 4;
      ctx.strokeStyle = c.grid; ctx.lineWidth = 0.5; ctx.fillStyle = c.text;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = "9px 'Work Sans', sans-serif";
      for (let k = 1; k <= rings; k++) {
        const rr = R * k / rings;
        ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke();
      }

      // Each sector centred on its compass direction. N = up = -PI/2 in canvas coords.
      const sectorAngle = (Math.PI * 2) / built.dirs.length; // 22.5°
      for (let di = 0; di < built.dirs.length; di++) {
        const centerAngle = -Math.PI / 2 + di * sectorAngle;
        const a0 = centerAngle - sectorAngle / 2;
        const a1 = centerAngle + sectorAngle / 2;
        // Stack bands from centre outward
        let innerR = 0;
        for (let bi = 0; bi < built.bins.length; bi++) {
          const n = built.counts[di][bi];
          if (n <= 0) continue;
          const outerR = innerR + (n / maxTotal) * R;
          ctx.beginPath();
          ctx.arc(cx, cy, outerR, a0, a1);
          ctx.arc(cx, cy, innerR, a1, a0, true);
          ctx.closePath();
          ctx.fillStyle = built.bins[bi].color;
          ctx.fill();
          ctx.strokeStyle = built.bins[bi].border;
          ctx.lineWidth = 0.6;
          ctx.stroke();
          innerR = outerR;
        }
      }

      // Cardinal + intercardinal labels (8 main directions, to reduce clutter)
      ctx.fillStyle = c.text; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = "10px 'Work Sans', sans-serif";
      const labelR = R + 12;
      for (let di = 0; di < built.dirs.length; di += 2) {
        const centerAngle = -Math.PI / 2 + di * sectorAngle;
        ctx.fillText(built.dirs[di], cx + Math.cos(centerAngle) * labelR, cy + Math.sin(centerAngle) * labelR);
      }

      // Legend at bottom, wrapped and centred
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = "10px 'Work Sans', sans-serif";
      const legendY = chartH + legendH / 2;
      const gap = 14, sw = 12, tp = 5;
      const widths = built.bins.map(b => sw + tp + ctx.measureText(b.label).width);
      const rows = [[]]; let rowW = 0;
      widths.forEach((w, bi) => { const add = (rows[rows.length - 1].length ? gap : 0) + w; if (rows[rows.length - 1].length && rowW + add > W - 8) { rows.push([bi]); rowW = w; } else { rows[rows.length - 1].push(bi); rowW += add; } });
      const rowH = 16, top = legendY - ((rows.length - 1) * rowH) / 2;
      rows.forEach((row, ri) => {
        const rw = row.reduce((a, bi) => a + widths[bi], 0) + gap * (row.length - 1);
        let x = Math.max(4, (W - rw) / 2); const y = top + ri * rowH;
        row.forEach(bi => {
          const bin = built.bins[bi];
          ctx.fillStyle = bin.color;
          ctx.fillRect(x, y - 6, sw, 12);
          ctx.strokeStyle = bin.border; ctx.lineWidth = 0.6;
          ctx.strokeRect(x, y - 6, sw, 12);
          ctx.fillStyle = c.text;
          ctx.fillText(bin.label, x + sw + tp, y);
          x += widths[bi] + gap;
        });
      });
    }

    draw();
    const ro = new ResizeObserver(() => draw());
    ro.observe(container);
    return () => ro.disconnect();
  }

  window.WindRose = { CLASSES, DIRS, classFor, count, render };
})();
