import test from 'node:test';
import assert from 'node:assert/strict';
import {HOUR, numeric, ordered, metricSeries, precipitationSeries, matchedDifference} from '../assets/pair-comparison-data.js';
const record = (h, values) => ({measurementDateTime: new Date(h * HOUR).toISOString(), ...values});
test('missing values are not zero; timestamps are sorted and deduplicated', () => {
  assert.equal(numeric(null), null);
  assert.equal(numeric(''), null);
  assert.equal(numeric(0), 0);
  assert.deepEqual(ordered([record(2, {}), record(1, {}), record(2, {})]).map(r => r.x), [HOUR, 2 * HOUR]);
});
test('temperature and wind retain nulls and break long gaps', () => {
  const rows = [record(1, {airTempAvg: -2}), record(2, {airTempAvg: null}), record(5, {airTempAvg: 4})];
  const result = metricSeries(rows, 'temperature', 0, 6 * HOUR);
  assert.deepEqual(result.points.map(p => p.y), [-2, null, 4]);
  assert.equal(metricSeries([record(1, {windSpeedAvg: -3})], 'wind', 0, 2 * HOUR).points.length, 0);
});
test('matched comparison is one-to-one and rejects distant timestamps', () => {
  assert.deepEqual(matchedDifference([{x: 0, y: 3}, {x: HOUR, y: 5}], [{x: 0, y: 1}, {x: HOUR, y: 3}]), {count: 2, difference: 2});
  assert.equal(matchedDifference([{x: 0, y: 3}], [{x: HOUR, y: 1}]).count, 0);
  assert.equal(matchedDifference([{x: 0, y: 3}, {x: 1, y: 5}], [{x: 0, y: 1}]).count, 1);
});
test('gauge resets and spikes are excluded, not counted as rain', () => {
  const rows = [100, 102, 0, 1, 100, 101].map((v, i) => record(i, {precipTotal: v}));
  const result = precipitationSeries(rows, 0, 6 * HOUR);
  assert.equal(result.total, 4);
  assert.equal(result.partial, true);
});
test('increment fallback works for pinned-zero total; valid dry weather remains zero', () => {
  const rows = [0, 1, 2].map((v, i) => record(i + 1, {precipTotal: 0, precipIncr: v}));
  assert.equal(precipitationSeries(rows, 0, 4 * HOUR).total, 3);
  assert.equal(precipitationSeries(rows.map(r => ({...r, precipIncr: 0})), 0, 4 * HOUR).total, 0);
  assert.equal(precipitationSeries([record(1, {})], 0, 4 * HOUR).total, null);
});
test('24h implausible precipitation is not plotted; long windows use their own totals', () => {
  const rows = [1, 2, 3, 4].map(h => record(h, {precipIncr: 50}));
  assert.equal(precipitationSeries(rows, 0, 24 * HOUR).total, null);
  assert.equal(precipitationSeries(rows, 0, 168 * HOUR).total, 200);
});
test('no accumulation spans missing hours or crosses the start boundary', () => {
  const rows = [record(0, {precipTotal: 10}), record(1, {precipTotal: 12}), record(5, {precipTotal: 20}), record(6, {precipTotal: 21})];
  const result = precipitationSeries(rows, 0.5 * HOUR, 7 * HOUR);
  assert.equal(result.total, 1);
  assert.equal(result.partial, true);
});
test('HS change is relative to the window start and rejects spikes', async () => {
  const {hsChangeSeries} = await import('../assets/pair-comparison-data.js');
  const rows = [100, 102, 180, 105, 103].map((v, i) => record(i, {snowHeight: v}));
  const result = hsChangeSeries(rows, 0, 6 * HOUR);
  assert.deepEqual(result.points.map(p => p.y), [0, 2, null, 5, 3]);
  assert.equal(result.total, 3);
  assert.equal(hsChangeSeries([record(1, {snowHeight: null})], 0, 2 * HOUR).total, null);
});
test('rolling HN / HS / HW use a baseline 24 h earlier', async () => {
  const {hn24Series, hs24Series, hw24Series} = await import('../assets/pair-comparison-data.js');
  const hs = [0, 12, 24, 25, 26].map((h, i) => record(h, {snowHeight: [100, 100, 105, 98, 110][i]}));
  const hn = hn24Series(hs, 20 * HOUR, 27 * HOUR);
  assert.deepEqual(hn.points.map(p => p.y), [5, null, null]); // settlement rejected; hour 26 has no baseline within 90 min
  assert.deepEqual(hs24Series(hs, 20 * HOUR, 27 * HOUR).points.map(p => p.y), [5, -2, null]);
  const gauge = Array.from({length: 30}, (_, h) => record(h, {precipTotal: 200 + h * 0.5}));
  const hw = hw24Series(gauge, 26 * HOUR, 29 * HOUR);
  assert.equal(hw.latest.y, 12);
  assert.equal(hn24Series([record(30, {snowHeight: 50})], 29 * HOUR, 31 * HOUR).latest, null);
});
test('HN24 prefers a direct new-snow sensor summed over 24 h', async () => {
  const {hn24Series} = await import('../assets/pair-comparison-data.js');
  const rows = Array.from({length: 30}, (_, h) => record(h, {newSnow: h >= 20 ? 1 : 0, snowHeight: 100}));
  const hn = hn24Series(rows, 25 * HOUR, 29 * HOUR);
  assert.equal(hn.latest.y, 10); // readings at hours 20–29 inclusive
  assert.equal(hn24Series(rows.map(r => ({...r, newSnow: 0})), 25 * HOUR, 29 * HOUR).latest.y, 0);
});
test('wind points carry a validated direction; series use plain HS / HN / HW labels', async () => {
  const {hn24Series, hs24Series, hw24Series} = await import('../assets/pair-comparison-data.js');
  const rows = [record(1, {windSpeedAvg: 10, windDirAvg: 270}), record(2, {windSpeedAvg: 12, windDirAvg: 400}), record(3, {windSpeedAvg: 5, windDirAvg: 360})];
  assert.deepEqual(metricSeries(rows, 'wind', 0, 4 * HOUR).points.map(p => p.dir), [270, null, 0]);
  assert.equal(metricSeries([record(1, {airTempAvg: 1})], 'temperature', 0, 2 * HOUR).points[0].dir, undefined);
  assert.equal(hn24Series([], 0, HOUR).method, 'HN');
  assert.equal(hs24Series([], 0, HOUR).method, 'HS');
  assert.equal(hw24Series([], 0, HOUR).method, 'HW');
});
test('interval bins align to Alberta time and HW intervals sum to the window total', async () => {
  const {bins, hwIntervals} = await import('../assets/pair-comparison-data.js');
  const b = bins(0, 24 * HOUR, 3);
  assert.equal(Math.abs((b[1].start - 6 * HOUR) % (3 * HOUR)), 0);
  const gauge = Array.from({length: 13}, (_, h) => record(h, {precipTotal: 100 + (h >= 4 && h <= 8 ? (h - 3) * 2 : h > 8 ? 10 : 0)}));
  const hw = hwIntervals(gauge, 0, 12 * HOUR, 1);
  assert.equal(hw.total, 10);
  assert.equal(hw.points.find(p => p.end === 4 * HOUR).y, 2);
  assert.equal(hw.cumulative.at(-1).y, 10);
});
test('HN from HS ignores sensor noise and settlement but counts slow snowfall', async () => {
  const {hnIntervals} = await import('../assets/pair-comparison-data.js');
  const noise = [-0.9, 0.9, -0.4, 0.6, 0, 0.8, -0.3, 0.5, 0, 0.7].map((v, h) => record(h, {snowHeight: Math.max(0, 50 + v)}));
  assert.equal(hnIntervals(noise, 0, 10 * HOUR, 1).total, 0);
  const slow = Array.from({length: 14}, (_, h) => record(h, {snowHeight: 50 + Math.min(h, 10) * 0.5}));
  const hn = hnIntervals(slow, 0, 14 * HOUR, 1);
  assert.ok(hn.total >= 4 && hn.total <= 5, `slow snowfall total ${hn.total}`);
  const settle = Array.from({length: 10}, (_, h) => record(h, {snowHeight: 80 - h}));
  assert.equal(hnIntervals(settle, 0, 10 * HOUR, 1).total, 0);
});
test('direct new-snow sensor is summed per bin; density needs both totals', async () => {
  const {hnIntervals, stormDensity} = await import('../assets/pair-comparison-data.js');
  const rows = Array.from({length: 6}, (_, h) => record(h + 1, {newSnow: h < 3 ? 2 : 0, snowHeight: 100}));
  const hn = hnIntervals(rows, 0, 6 * HOUR, 3);
  assert.equal(hn.source, 'new-snow sensor');
  assert.equal(hn.total, 6);
  assert.equal(stormDensity(10, 8), 80);
  assert.equal(stormDensity(1, 8), null);
  assert.equal(stormDensity(10, 0), null);
});
test('an empty edge sliver is not reported as a missing interval', async () => {
  const {hwIntervals} = await import('../assets/pair-comparison-data.js');
  const from = 7 * HOUR + 0.75 * HOUR; // window starts at :45 past an MST hour
  const gauge = Array.from({length: 8}, (_, h) => record(6 + h, {precipTotal: 100 + h}));
  const hw = hwIntervals(gauge, from, 13 * HOUR, 1);
  assert.equal(hw.partial, false);
  assert.equal(hw.total, 6); // 101 mm at 07:00 (baseline before the window) to 107 mm at 13:00
});

test('HSΔ is the median HS change since the range start, floored at 0, and sees snow during a depth dropout', async () => {
  const {hsDeltaSeries, hnIntervals} = await import('../assets/pair-comparison-data.js');
  // 40 cm, blank from hour 6 to 12 while snow fell, then 50 cm: HN restarts after the gap and misses it, HSΔ does not.
  const rows = Array.from({length: 25}, (_, h) => record(h, {snowHeight: h >= 6 && h <= 12 ? null : h < 6 ? 40 : 50}));
  const d = hsDeltaSeries(rows, 0, 24 * HOUR, 1);
  assert.equal(d.total, 10);
  assert.equal(d.partial, true);
  assert.equal(hnIntervals(rows, 0, 24 * HOUR, 1).total, 0);
  // A settling pack: 50 down to 46 gives 0, not -4.
  const settle = Array.from({length: 25}, (_, h) => record(h, {snowHeight: 50 - h / 6}));
  assert.equal(hsDeltaSeries(settle, 0, 24 * HOUR, 1).total, 0);
  assert.equal(hsDeltaSeries([], 0, 24 * HOUR, 1).total, null);
});
test('nearestPoint picks the closest reading with a value and skips gaps', async () => {
  const {nearestPoint} = await import('../assets/pair-comparison-data.js');
  const pts = [{x: 0, y: 100}, {x: HOUR, y: null}, {x: 2 * HOUR, y: 104}, {x: 5 * HOUR, y: 110}];
  assert.deepEqual(nearestPoint(pts, 1.2 * HOUR), {x: 2 * HOUR, y: 104});
  assert.deepEqual(nearestPoint(pts, 0.4 * HOUR), {x: 0, y: 100});
  assert.deepEqual(nearestPoint(pts, 9 * HOUR), {x: 5 * HOUR, y: 110});
  assert.equal(nearestPoint([{x: 0, y: null}], 0), null);
  assert.equal(nearestPoint([], 0), null);
});
