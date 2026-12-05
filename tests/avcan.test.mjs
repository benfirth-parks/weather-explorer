import test from "node:test";
import assert from "node:assert/strict";
import { convertMeasurement, newestFtsTime, fetchBackup, AVCAN_SOURCE } from "../netlify/functions/_avcan.mjs";

const H = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();

test("convertMeasurement maps shared fields only", () => {
  const r = convertMeasurement({ measurementDateTime: "2026-11-01T06:00:00Z", snowHeight: 11.2, airTempAvg: -2.6,
    windDirGust: 200, hourlyPrecip: 3, newSnow: 2, relativeHumidity: 40 });
  assert.deepEqual(r, { measurementDateTime: "2026-11-01T06:00:00.000Z", source: AVCAN_SOURCE,
    snowHeight: 11.2, airTempAvg: -2.6, windDirPeak: 200, relativeHumidity: 40 });
  assert.equal(convertMeasurement({ measurementDateTime: "2026-11-01T06:00:00Z" }), null);
});

test("newestFtsTime skips backup records", () => {
  const obs = [{ measurementDateTime: iso(0) }, { measurementDateTime: iso(H), source: AVCAN_SOURCE }];
  assert.equal(newestFtsTime(obs), 0);
});

test("fetchBackup only runs when FTS360 is 3 h+ behind and returns hours after it", async () => {
  const now = Date.UTC(2026, 10, 1, 20);
  const lastFts = now - 13 * H;
  const measurements = [-14, -13, -12, -1].map((h) => ({ measurementDateTime: iso(now + h * H), snowHeight: 10 }));
  let called = 0;
  const fetchImpl = async (url) => { called++; assert.match(String(url), /stations\/110\/measurements/); return { ok: true, json: async () => ({ measurements }) }; };
  const out = await fetchBackup("fts-boslo", [{ measurementDateTime: iso(lastFts) }], { now, fetchImpl });
  assert.deepEqual(out.map((r) => r.measurementDateTime), [iso(now - 12 * H), iso(now - H)]);
  assert.equal(await fetchBackup("fts-boslo", [{ measurementDateTime: iso(now - H) }], { now, fetchImpl }).then((r) => r.length), 0);
  assert.equal(await fetchBackup("fts-skoki", [{ measurementDateTime: iso(lastFts) }], { now, fetchImpl }).then((r) => r.length), 0);
  assert.equal(called, 1);
  // The live API answers with a bare array, newest first.
  const arrayImpl = async () => ({ ok: true, json: async () => [...measurements].reverse() });
  const fromArray = await fetchBackup("fts-boslo", [{ measurementDateTime: iso(lastFts) }], { now, fetchImpl: arrayImpl });
  assert.deepEqual(fromArray.map((r) => r.measurementDateTime), [iso(now - 12 * H), iso(now - H)]);
});

test("archive merge: FTS360 replaces backup records, backup never overwrites FTS360", async () => {
  const { mergeAndPrune } = await import("../netlify/functions/_weather-archive.mjs");
  const t1 = new Date().toISOString();
  const t2 = new Date(Date.now() - H).toISOString();
  const existing = [
    { measurementDateTime: t2, snowHeight: 5, precipIncr: 1 },
    { measurementDateTime: t1, snowHeight: 9, relativeHumidity: 40, source: AVCAN_SOURCE }
  ];
  const fromBackup = mergeAndPrune(existing, [{ measurementDateTime: t2, snowHeight: 99, source: AVCAN_SOURCE }]);
  assert.deepEqual(fromBackup[0], { measurementDateTime: t2, snowHeight: 5, precipIncr: 1 });
  const fromFts = mergeAndPrune(existing, [{ measurementDateTime: t1, snowHeight: 8 }]);
  assert.deepEqual(fromFts[1], { measurementDateTime: t1, snowHeight: 8 });
});

test("Kananaskis stations: Avalanche Canada every sync, from 6 h before the newest record, despiked", async () => {
  const { despike } = await import("../netlify/functions/_avcan.mjs");
  const { isKnownStation } = await import("../netlify/functions/_weather-archive.mjs");
  assert.ok(isKnownStation("kc-burstall") && isKnownStation("kc-aster"));
  const now = Date.UTC(2026, 10, 21, 15);
  const hs = [50, 50, 51, 146, 51, 52, 52];
  const measurements = hs.map((v, i) => ({ measurementDateTime: iso(now - (hs.length - i) * H), snowHeight: v, airTempAvg: -5 }));
  let asked = null;
  const fetchImpl = async (url) => { asked = new URL(String(url)); return { ok: true, json: async () => [...measurements].reverse() }; };
  // Archive current to 1 h ago: still fetched (no 3 h gate), starting 6 h before it.
  const newest = now - H;
  const out = await fetchBackup("kc-rundle", [{ measurementDateTime: iso(newest), source: AVCAN_SOURCE, airTempAvg: -5 }], { now, fetchImpl });
  assert.match(asked.pathname, /stations\/159\/measurements/);
  assert.equal(asked.searchParams.get("fromDate"), iso(newest - 6 * H));
  assert.equal(out.length, 6); // hours after newest - 6 h
  const spike = out.find((r) => r.hsDespiked);
  assert.equal(spike.snowHeight, null);
  assert.equal(out.filter((r) => r.hsDespiked).length, 1);
  // Empty archive: the last 7 days.
  await fetchBackup("kc-aster", [], { now, fetchImpl });
  assert.equal(asked.searchParams.get("fromDate"), iso(now - 7 * 24 * H));
  assert.deepEqual(despike([{ snowHeight: 10 }]), [{ snowHeight: 10 }]);
});

test("Kananaskis radiation stations: NOAA shortwave and Avalanche Canada weather for the same hour are joined", async () => {
  const { mergeAndPrune } = await import("../netlify/functions/_weather-archive.mjs");
  const t = new Date().toISOString();
  const rad = { measurementDateTime: t, source: "noaa", swIn: 180 };
  const wx = { measurementDateTime: t, source: AVCAN_SOURCE, airTempAvg: -4, snowHeight: 5 };
  for (const [a, b] of [[rad, wx], [wx, rad]]) {
    const [r] = mergeAndPrune([a], [b]);
    assert.equal(r.swIn, 180);
    assert.equal(r.airTempAvg, -4);
    assert.equal(r.snowHeight, 5);
  }
  // A NOAA record that carries weather still wins outright over Avalanche Canada.
  const noaaWx = { measurementDateTime: t, source: "noaa", airTempAvg: -2 };
  assert.deepEqual(mergeAndPrune([noaaWx], [wx])[0], noaaWx);
});

test("Kananaskis radiation stations: radiation-only records do not move the Avalanche Canada window", async () => {
  const now = Date.UTC(2026, 11, 5, 2);
  let asked = null;
  const fetchImpl = async (url) => { asked = new URL(String(url)); return { ok: true, json: async () => [] }; };
  const lastWx = now - 10 * 24 * H;
  const obs = [
    { measurementDateTime: iso(lastWx), source: AVCAN_SOURCE, airTempAvg: -3 },
    { measurementDateTime: iso(now - H), source: "noaa", swA: 1, swB: 2 }
  ];
  await fetchBackup("kc-burstall", obs, { now, fetchImpl });
  assert.equal(asked.searchParams.get("fromDate"), iso(now - 7 * 24 * H)); // backfills the 7 days the radiation hid
});
