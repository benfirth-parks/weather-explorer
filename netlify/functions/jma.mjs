/* GET /api/jma?station=jma-48141&hours=72 -> the station's records, in the same shape as /api/fts, for the
   Japan ski touring page (/japan/). AMeDAS stations come from the Blobs archive plus a live top-up from JMA;
   model points (jmamodel-*) from Open-Meteo's JMA model. See _jma.mjs. */
import { recordsFor } from "./_jma-archive.mjs";
import { JMA_STATIONS, MODEL_POINTS } from "./_jma.mjs";

const MAX_HOURS = 87600;
const json = (body, status, cache) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache || "no-store" },
});

export default async (request) => {
  const params = new URL(request.url).searchParams;
  const station = params.get("station");
  if (!station || !(JMA_STATIONS[station] || MODEL_POINTS[station])) return json({ error: "Invalid station" }, 400);
  const hours = Math.max(1, Math.min(MAX_HOURS, Math.round(Number(params.get("hours")) || 72)));
  try {
    const records = await recordsFor(station, hours);
    return json(records, 200, "public, max-age=300");
  } catch (e) {
    return json({ error: e.message || "Fetch failed" }, 502);
  }
};

export const config = { path: "/api/jma" };
