import { schedule } from "@netlify/functions";
import { runBackfill } from "./_noaa-history.mjs";
import { invalidateSeasons } from "./_longterm.mjs";
import { seasonOf } from "../../long-term/assets/lt-qc.js";

/* NOAA history backfill (see _noaa-history.mjs). Runs every minute except :13 to :17, clear of the
   archive sync at :15 (it writes the same station files). The lease keeps runs apart. Once every LRGS server comes up empty it only reads its state and stops. */
async function run() {
  const report = await runBackfill();
  const current = seasonOf(Date.now());
  const seasons = [...new Set((report.log || []).filter((r) => r.messages).map((r) => seasonOf(Date.parse(r.day))))]
    .filter((s) => s !== current);
  if (seasons.length) await invalidateSeasons(seasons);
  const { state, log } = report;
  console.log(JSON.stringify({ event: "noaa-backfill", state, log: (log || []).map(({ merged, ...r }) => r), rebuiltSeasons: seasons }));
  return new Response(JSON.stringify({ state, log }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

export default schedule("0-12,18-59 * * * *", run);
