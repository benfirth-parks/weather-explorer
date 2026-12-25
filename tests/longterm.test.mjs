import test from "node:test";
import assert from "node:assert/strict";
import { buildPairRows, seasonOf, seasonStartMs, dailySummary, HOUR_MS, ERROR_HS_MARK } from "../long-term/assets/lt-qc.js";
import { PAIRS, pairStations } from "../long-term/assets/lt-pairs.js";
import { parseWindow } from "../netlify/functions/longterm.mjs";

const T0 = Date.UTC(2026, 11, 1, 6); // 00:00 local (UTC-6)
const rec = (h, f) => ({ measurementDateTime: new Date(T0 + h * HOUR_MS).toISOString(), ...f });
const series = (vals, field = "snowHeight") => vals.map((v, h) => rec(h, v == null ? {} : { [field]: v }));

test("HS outside -4..300 is dropped and flagged", () => {
  const rows = buildPairRows(series([50, 400, -10, 51]), [], T0, T0 + 4 * HOUR_MS);
  assert.deepEqual(rows.map((r) => r.hs), [50, null, null, 51]);
  assert.deepEqual(rows.map((r) => r.errorHs), [0, ERROR_HS_MARK, ERROR_HS_MARK, 0]);
  assert.deepEqual(rows.map((r) => r.hsFilled), [50, 50, 50, 51]);
});

test("a one-hour jump over 15 cm is a spike; the next normal hour is kept", () => {
  const rows = buildPairRows(series([80, 80, 120, 81]), [], T0, T0 + 4 * HOUR_MS);
  assert.deepEqual(rows.map((r) => r.hs), [80, 80, null, 81]);
  assert.deepEqual(rows.map((r) => r.hnFiltered), [null, 0, 0, 0]); // a 1 cm rise is under the 2 cm noise floor
});

test("HN filtered counts rises of the 3 h median of 2 cm or more, and HN24 sums the last 24 h", () => {
  const vals = [10, 12, 11, 15, 15];
  const rows = buildPairRows(series(vals), [], T0, T0 + 5 * HOUR_MS);
  // medians 10, 11, 11, 12, 15: the 1 cm rise is noise; 10 -> 12 counts 2, 12 -> 15 counts 3
  assert.deepEqual(rows.map((r) => r.hnFiltered), [null, 0, 0, 2, 3]);
  assert.equal(rows[4].hn24Filtered, 5);
});

test("sensor wobble of 1 cm adds no new snow; slow steady snowfall still counts", () => {
  const wobble = Array.from({ length: 24 }, (_, h) => 100 + (h % 2));
  const w = buildPairRows(series(wobble), [], T0, T0 + 24 * HOUR_MS);
  assert.equal(w[23].hn24Filtered, 0);
  const steady = Array.from({ length: 13 }, (_, h) => 100 + h); // 1 cm/h for 12 h
  const s = buildPairRows(series(steady), [], T0, T0 + 13 * HOUR_MS);
  assert.ok(s[12].hn24Filtered >= 10 && s[12].hn24Filtered <= 12, `got ${s[12].hn24Filtered}`);
});

test("a sensor stuck on an error value after a gap is not accepted (Bow Summit 220.9)", () => {
  const vals = [60, 60, ...Array(20).fill(220.9), 59, 59];
  const rows = buildPairRows(series(vals), [], T0, T0 + vals.length * HOUR_MS);
  assert.ok(rows.slice(2, 22).every((r) => r.hs == null));
  assert.equal(rows[22].hs, 59);
  assert.equal(rows[23].hs, 59);
});

test("after a long gap a genuine change is accepted", () => {
  const vals = [60, ...Array(48).fill(null), 150];
  const rows = buildPairRows(series(vals), [], T0, T0 + vals.length * HOUR_MS);
  assert.equal(rows.at(-1).hs, 150);
});

test("temp high/low fall back to the hourly mean when the station sends no min/max", () => {
  const p = [rec(0, { airTempAvg: -5 }), rec(1, { airTempAvg: -6, airTempMin: -7, airTempMax: -5.5 })];
  const rows = buildPairRows(p, [], T0, T0 + 2 * HOUR_MS);
  assert.equal(rows[0].tempHigh, -5); assert.equal(rows[0].tempLow, -5); assert.equal(rows[0].tHlFromAvg, true);
  assert.equal(rows[1].tempHigh, -5.5); assert.equal(rows[1].tempLow, -7); assert.equal(rows[1].tHlFromAvg, undefined);
});

test("rain over 30 mm in an hour is a gauge fault; no-gauge stations get no 07:00 zero", () => {
  const totals = [100, 101, 140, 141];
  const rows = buildPairRows(series(totals, "precipTotal"), [], T0, T0 + 4 * HOUR_MS);
  assert.deepEqual(rows.map((r) => r.h2o1), [null, 1, null, 1]);
  const dry = buildPairRows(series(Array(31).fill(50), "snowHeight"), [], T0, T0 + 31 * HOUR_MS);
  assert.ok(dry.every((r) => r.h2o24 == null));
});

test("no gain is counted across a gap of more than 6 h", () => {
  const vals = [10, null, null, null, null, null, null, null, 30];
  const rows = buildPairRows(series(vals), [], T0, T0 + 9 * HOUR_MS);
  assert.equal(rows[8].hs, 30);
  assert.equal(rows[8].hnFiltered, null);
});

test("ΔHS 24h compares with the same hour yesterday", () => {
  const vals = Array.from({ length: 25 }, (_, h) => 100 + (h === 24 ? 8 : 0));
  const rows = buildPairRows(series(vals), [], T0, T0 + 25 * HOUR_MS);
  assert.equal(rows[24].dHs24, 8);
  assert.equal(rows[23].dHs24, null);
});

test("H2O: increments from precipTotal, emptying ignored, 24 h total at 06:00 local only", () => {
  const totals = Array.from({ length: 31 }, (_, h) => 100 + h * 0.5);
  totals[10] = 5; // gauge emptied
  for (let h = 11; h < 31; h++) totals[h] = 5 + (h - 10) * 0.5;
  const rows = buildPairRows(series(totals, "precipTotal"), [], T0, T0 + 31 * HOUR_MS);
  assert.equal(rows[10].h2o1, null);
  assert.equal(rows[11].h2o1, 0.5);
  const six = rows.filter((r) => new Date(r.t - 6 * HOUR_MS).getUTCHours() === 6).pop(); // 06:00 on day 2
  assert.equal(six.h2o24, 11.5); // 24 hourly values, one of them (the emptying) dropped
  const seven = rows.find((r) => new Date(r.t - 6 * HOUR_MS).getUTCHours() === 7);
  assert.equal(seven.h2o24, 0);
  assert.equal(rows[12].h2o24, null);
});

test("HS_2 comes from the second station; fallback fills missing temps", () => {
  const p = [rec(0, { snowHeight: 50 }), rec(1, { snowHeight: 51, airTempAvg: -4 })];
  const s = [rec(0, { snowHeight: 90 }), rec(1, { snowHeight: 500 })];
  const spiky = buildPairRows(p, [rec(0, { snowHeight: 90 }), rec(1, { snowHeight: 140 })], T0, T0 + 2 * HOUR_MS);
  assert.deepEqual(spiky.map((r) => r.hs2), [90, null]);
  const f = [rec(0, { airTempAvg: -9 })];
  const rows = buildPairRows(p, s, T0, T0 + 2 * HOUR_MS, f);
  assert.deepEqual(rows.map((r) => r.hs2), [90, null]);
  assert.deepEqual(rows.map((r) => r.tempAvg), [-9, -4]);
});

test("season runs 1 July to 30 June on the site clock", () => {
  assert.equal(seasonOf(Date.UTC(2026, 5, 30, 12)), "2025-2026");
  assert.equal(seasonOf(Date.UTC(2026, 6, 1, 6)), "2026-2027");
  assert.equal(seasonOf(Date.UTC(2026, 6, 1, 5)), "2025-2026");
  assert.equal(new Date(seasonStartMs("2026-2027")).toISOString(), "2026-07-01T06:00:00.000Z");
});

test("daily summary groups by local day", () => {
  const rows = buildPairRows(series(Array.from({ length: 30 }, () => 40)), [], T0, T0 + 30 * HOUR_MS);
  const d = dailySummary(rows);
  assert.equal(d.length, 2);
  assert.equal(d[0].hs, 40);
  assert.equal(d[1].dHs24, 0);
  assert.equal(d[0].season, "2026-2027");
});

test("pairs: six, each with known station ids", () => {
  assert.equal(PAIRS.length, 6);
  for (const p of PAIRS) for (const id of pairStations(p)) assert.match(id, /^fts-/);
});

test("window parsing: default 14 days, rejects bad and over-long windows", () => {
  const now = Date.UTC(2026, 11, 19, 12, 30);
  const w = parseWindow(new URLSearchParams(""), now);
  assert.equal((w.toMs - w.fromMs) / HOUR_MS, 14 * 24 + 1);
  assert.ok(parseWindow(new URLSearchParams("from=x"), now).error);
  assert.ok(parseWindow(new URLSearchParams("from=2020-01-01&to=2026-01-01"), now).error);
});

import { resolutionFor, smoothRows } from "../long-term/assets/lt-qc.js";
test("resolution widens with the range: 1 h to 7 d, 3 h to 31 d, 6 h to 120 d, then daily, weekly past 3 years", () => {
  const D = 24 * HOUR_MS;
  assert.deepEqual([3, 7, 8, 31, 32, 120, 121, 1100, 1101].map((d) => resolutionFor(d * D)), [1, 1, 3, 3, 6, 6, 24, 24, 168]);
});
test("smoothing: means, extremes, sums, vector-mean direction, calendar-day buckets", () => {
  const rows = Array.from({ length: 48 }, (_, h) => ({
    t: T0 + h * HOUR_MS, hs: 100 + h, tempAvg: h % 2 ? -2 : -4, tempLow: -5 - (h % 3), tempHigh: h,
    wspd: 10, mxSpd: h === 5 ? 80 : 20, mxDir: h === 5 ? 90 : 180, dir: h % 2 ? 350 : 10,
    hnFiltered: 1, h2o1: 0.5, h2o24: null, errorHs: 0
  }));
  const day = smoothRows(rows, 24);
  assert.equal(day.length, 2);
  assert.equal(day[0].t, T0); // T0 is local midnight
  assert.equal(day[0].hs, 111.5);
  assert.equal(day[0].tempAvg, -3);
  assert.equal(day[0].tempLow, -7);
  assert.equal(day[0].tempHigh, 23);
  assert.equal(day[0].mxSpd, 80);
  assert.equal(day[0].mxDir, 90);
  assert.equal(day[0].hnFiltered, 24);
  assert.equal(day[0].h2o1, 12);
  assert.equal(day[0].dir, 0);
  assert.equal(smoothRows(rows, 1), rows);
});

test("extra sources (feedback 20 Dec 2026): precip gauge, RH station, second temp, duplicate HS, snow scale", () => {
  const primary = [0, 1, 2].map((h) => rec(h, { snowHeight: 50, airTempAvg: -5, relativeHumidity: 99, precipIncr: 7, newSnow: [120, 121, 9999][h] }));
  const gauge = [0, 1, 2].map((h) => rec(h, { precipTotal: [100, 101.5, 103] [h] }));
  const rh = [0, 1, 2].map((h) => rec(h, { relativeHumidity: 80 + h }));
  const t2 = [0, 1, 2].map((h) => rec(h, { airTempAvg: 1 + h }));
  const alt = [0, 1, 2].map((h) => rec(h, { snowHeight: [48, 49, 200][h] }));
  const rows = buildPairRows(primary, [], T0, T0 + 3 * HOUR_MS, [], { precip: gauge, rh, temp2: t2, hsAlt: alt, snowScale: true });
  assert.deepEqual(rows.map((r) => r.h2o1), [null, 1.5, 1.5]); // from the gauge station, not the primary's 7
  assert.deepEqual(rows.map((r) => r.h2oTotal), [100, 101.5, 103]);
  assert.deepEqual(rows.map((r) => r.rh), [80, 81, 82]);           // the RH station's, not the primary's 99
  assert.deepEqual(rows.map((r) => r.tempAvg2), [1, 2, 3]);
  assert.deepEqual(rows.map((r) => r.hsAlt), [48, 49, null]);      // spike rule as for HS_2
  assert.deepEqual(rows.map((r) => r.sw), [120, 121, null]);       // out-of-range reading dropped
  const plain = buildPairRows(primary, [], T0, T0 + 3 * HOUR_MS);
  assert.equal(plain[1].h2o1, 7);
  assert.equal(plain[1].rh, 99);
  assert.ok(!("sw" in plain[1]) && !("tempAvg2" in plain[1]) && !("hsAlt" in plain[1]));
});

test("pairs: Bow precip from AB Env, Simpson precip and second temp from Vermillion, Sunshine RH from Lookout", () => {
  const p = Object.fromEntries(PAIRS.map((x) => [x.id, x]));
  assert.equal(p["bow-vulture"].precip, "fts-bowprecip");
  assert.equal(p["simpson-vermillion"].precip, "fts-vermillion");
  assert.equal(p["simpson-vermillion"].temp2, "fts-vermillion");
  assert.equal(p["sunshine-lookout"].rh, "fts-lookout");
  assert.ok(pairStations(p["bow-vulture"]).includes("fts-bowprecip"));
});

test("feedback 20 Dec (2nd): high-station temp, Mx dir from the max-gust hour", async () => {
  const { smoothRows } = await import("../long-term/assets/lt-qc.js");
  const prim = [0, 1, 2].map((h) => rec(h, { airTempAvg: -3, windSpeedAvg: 10, windSpeedGust: [20, 45, 30][h], windDirAvg: [90, 250, 180][h] }));
  const up = [0, 1, 2].map((h) => rec(h, { airTempAvg: -9 - h }));
  const rows = buildPairRows(prim, up, T0, T0 + 3 * HOUR_MS);
  assert.deepEqual(rows.map((r) => r.tempUp), [-9, -10, -11]);
  assert.deepEqual(rows.map((r) => r.mxDir), [90, 250, 180]);
  assert.ok(rows.every((r) => r.mxDirFromAvg));
  const [day] = smoothRows(rows, 24);
  assert.equal(day.mxSpd, 45);
  assert.equal(day.mxDir, 250);
  assert.ok(day.mxDirFromAvg);
  const sent = buildPairRows([rec(0, { windSpeedGust: 30, windDirAvg: 10, windDirPeak: 300 })], [], T0, T0 + HOUR_MS);
  assert.equal(sent[0].mxDir, 300);
  assert.ok(!sent[0].mxDirFromAvg);
});

test("feedback 20 Dec (3rd): temp low is the low station alone, no fallback", () => {
  const prim = [rec(0, { airTempAvg: -4 }), rec(1, { snowHeight: 50 })];
  const fb = [rec(0, { airTempAvg: -12 }), rec(1, { airTempAvg: -13 })];
  const rows = buildPairRows(prim, fb, T0, T0 + 2 * HOUR_MS, fb);
  assert.deepEqual(rows.map((r) => r.tempLo), [-4, null]);
  assert.deepEqual(rows.map((r) => r.tempUp), [-12, -13]);
  assert.equal(rows[1].tempAvg, -13); // the summary's mean still falls back
});

test("feedback 24 Dec: wind comes from the pair's wind station when the primary sends none; temperature still falls back", () => {
  const prim = [rec(0, { airTempAvg: -4 }), rec(1, { snowHeight: 50 })];
  const fb = [rec(0, { airTempAvg: -12, windSpeedAvg: 20, windDirAvg: 90 }), rec(1, { airTempAvg: -13, windSpeedAvg: 30 })];
  const wind = [rec(0, { windSpeedAvg: 35, windDirAvg: 200, windSpeedGust: 50 }), rec(1, { windSpeedAvg: 36, windDirAvg: 210 })];
  const rows = buildPairRows(prim, [], T0, T0 + 2 * HOUR_MS, fb, { wind });
  assert.deepEqual(rows.map((r) => r.wspd), [35, 36]);
  assert.deepEqual(rows.map((r) => r.dir), [200, 210]);
  assert.deepEqual(rows.map((r) => r.tempAvg), [-4, -13]);
  assert.ok(rows.every((r) => r.fbWind));
  assert.ok(!rows[0].fb);
  assert.equal(rows[1].fb, true);
});

test("feedback 24 Dec: a primary wind reading still wins over the wind station", () => {
  const prim = [rec(0, { windSpeedAvg: 10, windDirAvg: 5 })];
  const wind = [rec(0, { windSpeedAvg: 35, windDirAvg: 200 })];
  const [row] = buildPairRows(prim, [], T0, T0 + HOUR_MS, [], { wind });
  assert.equal(row.wspd, 10);
  assert.ok(!row.fbWind);
});

test("feedback 24 Dec: Simpson-Vermillion takes wind from Simpson Upper and fetches it", () => {
  const p = PAIRS.find((x) => x.id === "simpson-vermillion");
  assert.equal(p.wind, "fts-simpup");
  assert.equal(p.fallback, "fts-vermillion");
  assert.ok(pairStations(p).includes("fts-simpup"));
});

test("a daily bucket's HN24 is the 24 h sum at its last hour, not the largest in the day (25 Dec feedback)", () => {
  // 00:00 MT starts at 06:00 UTC on the site clock (UTC-6), so one day = 24 rows from T0 = 6 h.
  const start = 6 * HOUR_MS;
  // Hand-checked: the rolling 24 h sum is 7 at every hour except 05:00, where a storm lifts it to 30.
  const day = Array.from({ length: 24 }, (_, h) => ({ t: start + h * HOUR_MS, hnFiltered: 0, hn24Filtered: h === 5 ? 30 : 7 }));
  const [d] = smoothRows(day, 24);
  assert.equal(d.hn24Filtered, 7);
});
