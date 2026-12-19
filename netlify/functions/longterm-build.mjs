import { schedule } from "@netlify/functions";
import { buildAll } from "./_longterm.mjs";

/* Long-term tool: builds the per-season daily summaries (see _longterm.mjs). Hourly at :40, after
   the archive sync at :15. Completed seasons are built once; each run only rebuilds the current
   season (every 6 h) and fills any season not built yet. */
async function run() {
  const report = await buildAll();
  console.log(JSON.stringify({ event: "longterm-build", report }));
  return new Response(JSON.stringify(report), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

export default schedule("40 * * * *", run);
