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
  assert.deepEqual(rows.map((r) => r.hnFiltered), [null, 0, 0, 1]);
});

test("HN filtered counts gains only, and HN24 sums the last 24 h", () => {
  const vals = [10, 12, 11, 15, 15];
  const rows = buildPairRows(series(vals), [], T0, T0 + 5 * HOUR_MS);
  assert.deepEqual(rows.map((r) => r.hnFiltered), [null, 2, 0, 4, 0]);
  assert.equal(rows[4].hn24Filtered, 6);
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
  assert.equal(d[0].hsAvg, 40);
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
