/* Scheduled every 30 minutes (at :07 and :37): archives AMeDAS observations for the Japan page into
   Netlify Blobs, so ranges longer than the ~10 days JMA keeps online fill in over time. */
import { syncJma } from "./_jma-archive.mjs";

export default async () => {
  const summary = await syncJma();
  console.log(JSON.stringify(summary));
  if (!summary.succeeded) throw new Error("All JMA station syncs failed");
  return new Response(JSON.stringify(summary), { status: 200, headers: { "content-type": "application/json; charset=utf-8" } });
};

export const config = { schedule: "7,37 * * * *" };
