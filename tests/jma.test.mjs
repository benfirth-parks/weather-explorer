import test from 'node:test';
import assert from 'node:assert/strict';
import {blockFor, blocksBetween, pointUrl, jstKeyToMs, parsePointBlock, dirFromCode, mergeRecords, modelRecords, modelUrl, freeAirWind, fetchLive, monthKeysBetween, JMA_STATIONS, MODEL_POINTS} from '../netlify/functions/_jma.mjs';

/* Kutchan (16217), the 06:00 and 06:10 JST rows of 20 Dec 2026 as JMA served them (some fields left out). */
const KUTCHAN = {
  '20261220060000': {temp: [-8.7, 0], humidity: [79, 0], snow: [40, 0], precipitation10m: [0.0, 0], precipitation1h: [0.5, 0], windDirection: [13, 0], wind: [5.7, 0], gustTime: {hour: 5, minute: 52}, gust: [15.1, 0]},
  '20261220061000': {temp: [-8.6, 0], humidity: [75, 0], precipitation10m: [0.5, 0], windDirection: [13, 0], wind: [7.8, 0], gustTime: {hour: 6, minute: 4}, gust: [16.0, 0]},
  '20261220062000': {temp: [null, 5], precipitation10m: [0.0, 0], windDirection: [0, 0], wind: [0.2, 0]},
};

test('JMA: 3 hour JST blocks and their URLs', () => {
  const t = Date.UTC(2026, 11, 19, 22, 50); // 07:50 JST on the 20th
  const b = blockFor(t);
  assert.deepEqual([b.date, b.hh], ['20261220', '06']);
  assert.equal(b.start, Date.UTC(2026, 11, 19, 21));
  assert.equal(pointUrl('16217', b), 'https://www.jma.go.jp/bosai/amedas/data/point/16217/20261220_06.json');
  const list = blocksBetween(t - 7 * 3600000, t);
  assert.deepEqual(list.map(x => x.hh), ['00', '03', '06']);
  assert.equal(jstKeyToMs('20261220060000'), Date.UTC(2026, 11, 19, 21));
});

test('JMA: point rows become explorer records (km/h, degrees, quality flags)', () => {
  const recs = parsePointBlock(KUTCHAN, JMA_STATIONS['jma-16217']);
  assert.equal(recs.length, 3);
  assert.deepEqual(recs[0], {measurementDateTime: '2026-12-19T21:00:00.000Z', airTempAvg: -8.7, relativeHumidity: 79, precipIncr: 0, snowHeight: 40, windSpeedAvg: 20.5, windDirAvg: 292.5, windSpeedGust: 54.4});
  /* 05:52 falls in the 05:50-06:00 interval of the 06:00 row. */
  /* The day's gust high was set at 06:04, inside the 06:00-06:10 interval. */
  assert.equal(recs[1].windSpeedGust, 57.6);
  assert.equal(recs[1].snowHeight, undefined);
  /* A flagged temperature is dropped; calm has no direction. */
  assert.equal(recs[2].airTempAvg, undefined);
  assert.equal(recs[2].windDirAvg, undefined);
  assert.equal(dirFromCode(16), 0);
  assert.equal(dirFromCode(4), 90);
});

test('JMA: fields a station does not measure are left out', () => {
  const recs = parsePointBlock(KUTCHAN, JMA_STATIONS['jma-16272']); // Niseko: precipitation only
  assert.ok(recs.every(r => r.airTempAvg === undefined && r.windSpeedAvg === undefined && r.snowHeight === undefined));
  assert.equal(recs[1].precipIncr, 0.5);
});

test('JMA: live fetch skips missing blocks and merges by time', async () => {
  const now = Date.UTC(2026, 11, 19, 22, 50);
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith('20261220_06.json')) return {ok: true, status: 200, json: async () => KUTCHAN};
    return {ok: false, status: 404};
  };
  const recs = await fetchLive('jma-16217', now - 6 * 3600000, now, {fetchImpl});
  assert.equal(recs.length, 3);
  assert.equal(calls.length, 3);
  const merged = mergeRecords(recs, [{measurementDateTime: '2026-12-19T21:00:00.000Z', airTempAvg: -9}]);
  assert.equal(merged[0].airTempAvg, -9);
  assert.equal(merged[0].snowHeight, 40);
});

test('JMA: model points read Open-Meteo hourly values up to now', () => {
  const json = {hourly: {time: ['2026-12-19T21:00', '2026-12-19T22:00', '2026-12-19T23:00'], temperature_2m: [-13.6, -13.4, -13], precipitation: [0.7, 0.5, 0.2], wind_speed_10m: [12.8, 14, 15], wind_direction_10m: [281, 285, 290], wind_gusts_10m: [null, null, null], relative_humidity_2m: [81, 82, 83]}};
  const recs = modelRecords(json, Date.UTC(2026, 11, 19, 22, 30));
  assert.equal(recs.length, 2);
  assert.deepEqual(recs[1], {measurementDateTime: '2026-12-19T22:00:00.000Z', airTempAvg: -13.4, relativeHumidity: 82, precipIncr: 0.5, windSpeed10m: 14, windSpeedAvg: 14, windDirAvg: 285});
  assert.match(modelUrl('jmamodel-annupuri', 3), /models=jma_seamless/);
  assert.match(modelUrl('jmamodel-annupuri', 3), /elevation=1308/);
});

test('JMA: archive month files cover a range', () => {
  const keys = monthKeysBetween('jma-48141', Date.UTC(2026, 10, 20), Date.UTC(2027, 0, 2));
  assert.deepEqual(keys, ['stations/jma-48141/2026-11.json', 'stations/jma-48141/2026-12.json', 'stations/jma-48141/2027-01.json']);
});

test('JMA: every station and model point has a group and elevation', () => {
  for (const [id, s] of Object.entries({...JMA_STATIONS, ...MODEL_POINTS})) {
    assert.ok([1, 2, 3, 4, 5, 6, 7].includes(s.group), id);
    assert.ok(Number.isFinite(s.elevation), id);
  }
});

test('JMA: the Japan page lists every station and model point', async () => {
  const {readFileSync} = await import('node:fs');
  const page = readFileSync(new URL('../japan/index.html', import.meta.url), 'utf8');
  for (const id of [...Object.keys(JMA_STATIONS), ...Object.keys(MODEL_POINTS)]) assert.ok(page.includes(`"stationId":"${id}"`), id);
  assert.ok(page.includes('/api/jma?station='));
});

test('JMA: model wind is the free-air wind at the point, between pressure levels', () => {
  const h = {time: ['2026-12-19T21:00'], wind_speed_10m: [7], wind_direction_10m: [280], snowfall: [0.7], precipitation: [1],
    geopotential_height_850hPa: [1400], wind_speed_850hPa: [30], wind_direction_850hPa: [260],
    geopotential_height_800hPa: [1900], wind_speed_800hPa: [70], wind_direction_800hPa: [275],
    geopotential_height_700hPa: [2900], wind_speed_700hPa: [100], wind_direction_700hPa: [285]};
  assert.deepEqual(freeAirWind(h, 0, 2300), {speed: 82, dir: 275, level: 800});
  assert.deepEqual(freeAirWind(h, 0, 1000), {speed: 30, dir: 260, level: 850});
  assert.deepEqual(freeAirWind(h, 0, 3200), {speed: 100, dir: 285, level: 700});
  const [rec] = modelRecords({hourly: h}, Date.UTC(2026, 11, 20), 1650);
  assert.equal(rec.windSpeedAvg, 50);
  assert.equal(rec.windSpeed10m, 7);
  assert.equal(rec.snowfallModel, 0.7);
  assert.match(modelUrl('jmamodel-karamatsu', 2), /wind_speed_700hPa/);
});

test('JMA: snow-depth stations keep JMA snowfall totals and sunshine on the hour', () => {
  const block = {'20261220060000': {snow: [37, 0], snow1h: [1, 0], snow24h: [16, 0], sun1h: [0.4, 0]}, '20261220061000': {sun1h: [0.5, 0], temp: [-9, 0]}};
  const recs = parsePointBlock(block, {snow: true});
  assert.equal(recs[0].jmaSnow24h, 16);
  assert.equal(recs[0].jmaSnow1h, 1);
  assert.equal(recs[0].sun1h, 0.4);
  assert.equal(recs[1].sun1h, undefined);
  assert.equal(parsePointBlock(block, {snow: false})[0].jmaSnow24h, undefined);
});
