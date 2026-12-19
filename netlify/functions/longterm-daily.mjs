/* GET /api/longterm-daily?pair=<id>
   Daily summaries for one Power BI station pair, every season since 2015-2016 (long-term tool,
   historic tabs). Rows have the same field names as /api/longterm, one per site-clock day. */
import { loadDaily } from "./_longterm.mjs";
import { pairById } from "../../long-term/assets/lt-pairs.js";

const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", ...extra }
});

export default async (request) => {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
  const pair = pairById(new URL(request.url).searchParams.get("pair"));
  if (!pair) return json({ error: "Invalid pair" }, 400);
  try {
    const { days, pending } = await loadDaily(pair);
    return json({ pair: pair.id, name: pair.name, resolution: 24, pending, rows: days }, 200,
      { "Cache-Control": pending.length || !days.length ? "no-store" : "public, max-age=300, s-maxage=1800, stale-while-revalidate=3600" });
  } catch (err) {
    console.error(err);
    return json({ error: "Long-term daily data unavailable", details: err.message }, 500);
  }
};

export const config = { path: "/api/longterm-daily" };
