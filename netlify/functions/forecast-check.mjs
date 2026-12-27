/* GET /api/forecast-check -> {end, stations: [{id, name, elevation, days}]}: day-ahead model precipitation against
   each gauge, 24 h to 07:00, last 7 days (see _forecast-check.mjs). */
import { readArchive } from "./_weather-archive.mjs";
import { forecastCheck } from "./_forecast-check.mjs";

export default async () => {
  const check = await forecastCheck({ readArchive });
  return new Response(JSON.stringify(check ?? { error: "forecast unavailable" }), {
    status: check ? 200 : 502,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": check ? "public, max-age=900" : "no-store" },
  });
};

export const config = { path: "/api/forecast-check" };
