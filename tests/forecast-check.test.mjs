import test from 'node:test';
import assert from 'node:assert/strict';
import {CHECK_MODELS, CHECK_STATIONS, checkStation, forecastCheck, forecastCheckUrl, lastSeven, verdict} from '../netlify/functions/_forecast-check.mjs';

const HOUR = 3600000, DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 28, 15); // 09:00 Alberta
const END = Date.UTC(2026, 11, 28, 13);
const start = END - 13 * DAY;
const hours = Array.from({length: 13 * 24 + 1}, (_, i) => start + i * HOUR);

/* mm(model index, hour end) for every model, as Open-Meteo sends it. */
const answer = (mm) => ({hourly: {time: hours.map(x => x / 1000), ...Object.fromEntries(CHECK_MODELS.map((m, k) => [`precipitation_previous_day1_${m.id}`, hours.map(x => mm(k, x))]))}});
/* A running-total gauge that rises rate(hour end) mm each hour; skip(x) drops the reading. */
function gauge(rate, skip = () => false) {
  let total = 100;
  return hours.map(x => ({measurementDateTime: new Date(x).toISOString(), precipTotal: Math.round((total += rate(x)) * 100) / 100})).filter((_, i) => !skip(hours[i]));
}

test('forecast check: the day ends at the last 07:00 Alberta time', () => {
  assert.equal(lastSeven(NOW), END);
  assert.equal(lastSeven(END), END);
  assert.equal(lastSeven(END - 1), END - DAY);
});
test('forecast check: 24 h sums for the gauge and each model, newest day first', () => {
  const days = checkStation(gauge(x => (x > END - DAY ? 0.5 : 0.1)), answer(k => 0.1 * (k + 1)), NOW);
  assert.equal(days.length, 7);
  assert.equal(days[0].measured, 12);
  assert.equal(days[1].measured, 2.4);
  assert.deepEqual(days[0].models.map(m => m.mm), [2.4, 4.8, 7.2, 9.6, 12]);
  assert.deepEqual(days[0].range, {min: 2.4, max: 12});
  assert.equal(days[0].verdict, 'within');
});
test('forecast check: a model with a missing hour is left out, not counted low', () => {
  const [d] = checkStation(gauge(() => 0.1), answer((k, x) => (k === 0 && x === END - 3 * HOUR ? null : 1)), NOW);
  assert.equal(d.models[0].mm, null);
  assert.deepEqual(d.range, {min: 24, max: 24});
});
test('forecast check: a model stuck at zero while the others are wet is left out', () => {
  const [d] = checkStation(gauge(() => 0.1), answer(k => (k === 3 ? 0 : 0.1)), NOW);
  assert.equal(d.models[3].mm, null);
  assert.deepEqual(d.range, {min: 2.4, max: 2.4});
  assert.equal(checkStation(gauge(() => 0), answer(() => 0), NOW)[0].models[3].mm, 0); // dry everywhere
});
test('forecast check: gaps, a gauge that is not reporting and no archive give no measured value', () => {
  const some = answer(() => 0.2);
  const gaps = checkStation(gauge(() => 0.1, x => x > END - 8 * HOUR), some, NOW);
  assert.deepEqual([gaps[0].measured, gaps[0].reason, gaps[0].verdict], [null, 'gaps', null]);
  assert.equal(gaps[1].reason, null);
  assert.equal(checkStation(gauge(() => 0), some, NOW)[0].reason, 'offline');
  assert.equal(checkStation(gauge(() => 0), answer(() => 0), NOW)[0].measured, 0); // dry, and forecast dry
  assert.equal(checkStation(null, some, NOW)[0].reason, 'unavailable');
});
test('forecast check: verdict needs 1 mm outside the range', () => {
  const r = {min: 2, max: 5};
  assert.deepEqual([6, 5.9, 1.1, 1].map(v => verdict(v, r)), ['above', 'within', 'within', 'below']);
  assert.equal(verdict(null, r), null);
});
test('forecast check: one request for all stations; a failed one gives null', async () => {
  assert.equal(new URL(forecastCheckUrl()).searchParams.get('latitude').split(',').length, CHECK_STATIONS.length);
  const readArchive = async () => ({observations: gauge(() => 0.1)});
  assert.equal(await forecastCheck({now: NOW, readArchive, fetchImpl: async () => ({ok: false, status: 503})}), null);
  const ok = await forecastCheck({now: NOW, readArchive, fetchImpl: async () => ({ok: true, json: async () => CHECK_STATIONS.map(() => answer(() => 0.1))})});
  assert.equal(ok.stations[3].days[0].measured, 2.4);
});
