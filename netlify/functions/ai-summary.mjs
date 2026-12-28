/* GET /api/ai-summary
   Returns { summary, generated_at, cached, model, station_count }.

   Uses Netlify Blobs as a 30-minute cache so we don't hit the Claude API
   on every page load. Force a refresh with ?refresh=1.

   Env vars required:
     CLAUDE_API_KEY      - Anthropic API key (see _claude.mjs)
     CLAUDE_MODEL        - (optional) defaults to "claude-haiku-5-5"
     AI_SUMMARY_TTL_SEC  - (optional) cache TTL in seconds, defaults to 1800

   Uses Claude Haiku without web search, because we already hand the model the
   full station snapshot — no retrieval needed. */

import { getStore } from "@netlify/blobs";
import { fetchBackCheck } from "./_rdps.mjs";
import { HN_GAUGE_CHECK_IDS } from "../../assets/pair-comparison-data.js";
import { bandRows, bandTableMarkdown, buildSnapshot, headlineSnapshot, SYSTEM_PROMPT } from "./_ai-summary.mjs";
import { inversionNoteMarkdown } from "../../assets/inversion.js";
import { askClaude, DEFAULT_MODEL } from "./_claude.mjs";
import { readArchive, selectHours } from "./_weather-archive.mjs";
import { SNOW_PAIRS, SNOW_PAIR_HOURS, snowFigures, snowPairsMarkdown } from "./_snow-pairs.mjs";

const CACHE_STORE = "rockies-weather-ai-summary-v16"; /* v16: headline written by Claude Haiku */
const CACHE_KEY = "latest.json";
const DEFAULT_TTL_SEC = 30 * 60;

function json(body, init = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(init.headers || {})
    }
  });
}

async function readCache() {
  try {
    return await getStore(CACHE_STORE).get(CACHE_KEY, { type: "json" });
  } catch {
    return null;
  }
}

async function writeCache(payload) {
  try {
    await getStore(CACHE_STORE).setJSON(CACHE_KEY, payload);
  } catch (error) {
    console.error("ai-summary cache write failed:", error.message);
  }
}

function isFresh(cached, ttlSec) {
  if (!cached?.generated_at) return false;
  const age = (Date.now() - new Date(cached.generated_at).getTime()) / 1000;
  return age < ttlSec;
}

export default async (request) => {
  if (request.method !== "GET") {
    return json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "GET" } });
  }

  try {
    const url = new URL(request.url);
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const ttlSec = Number(process.env.AI_SUMMARY_TTL_SEC || DEFAULT_TTL_SEC);

    if (!forceRefresh) {
      const cached = await readCache();
      if (isFresh(cached, ttlSec)) {
        return json({ ...cached, cached: true }, {
          status: 200,
          headers: {
            "Cache-Control": `public, max-age=60, s-maxage=${ttlSec}, stale-while-revalidate=600`,
            "X-AI-Summary-Cache": "hit"
          }
        });
      }
    }

    if (!process.env.CLAUDE_API_KEY) {
      return json({ error: "Missing CLAUDE_API_KEY env var" }, { status: 500 });
    }

    /* All Banff stations feed the band table; the valley fire stations are
       kept out of what the AI headline sees (see SUMMARY_EXCLUDED_IDS). */
    const snapshot = await buildSnapshot({ hours: 24 });
    const headline = headlineSnapshot(snapshot);
    const model = process.env.CLAUDE_MODEL || DEFAULT_MODEL;

    const userContent = `Write the one-sentence headline for the last 24 hours of weather actuals across all stations below. Follow every rule in your system prompt.\n\nSnapshot JSON:\n\`\`\`json\n${JSON.stringify(headline, null, 2)}\n\`\`\``;

    const reply = await askClaude({
      apiKey: process.env.CLAUDE_API_KEY,
      model,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userContent }],
      maxTokens: 200
    });

    if (!reply.ok) {
      console.error(`Claude API ${reply.status}:`, reply.detail);
      return json({
        error: "AI provider error",
        status: reply.status,
        details: reply.detail.slice(0, 500)
      }, { status: 502 });
    }

    const summaryText = reply.text;

    if (!summaryText) {
      return json({ error: "Empty summary from model" }, { status: 502 });
    }

    /* HN24, HST and HS per station pair, computed as in the 24h table rather than written by the model. */
    let snowBlock = "";
    try {
      const now = Date.now();
      const rows = await Promise.all(SNOW_PAIRS.map(async (pair) => {
        const archive = await readArchive(pair.snow);
        const forecast = HN_GAUGE_CHECK_IDS.has(pair.snow) ? await fetchBackCheck(pair.snow) : null;
        return { ...pair, ...snowFigures(selectHours(archive, SNOW_PAIR_HOURS), now, { hn: pair.hn, id: pair.snow, forecast }) };
      }));
      snowBlock = snowPairsMarkdown(rows);
    } catch (error) {
      console.error("ai-summary snow pairs failed:", error.message);
    }

    /* Brief table by elevation band, computed rather than written by the model. */
    const table = bandTableMarkdown(bandRows(snapshot.stations));

    const payload = {
      /* The inversion warning, when there is one, leads the headline. */
      summary: [inversionNoteMarkdown(snapshot.temperature_inversion), summaryText, table, snowBlock].filter(Boolean).join("\n\n"),
      generated_at: new Date().toISOString(),
      window_hours: snapshot.window_hours,
      station_count: snapshot.station_count,
      temperature_inversion: snapshot.temperature_inversion,
      model,
      usage: reply.usage,
      cached: false
    };

    await writeCache(payload);

    return json(payload, {
      status: 200,
      headers: {
        "Cache-Control": `public, max-age=60, s-maxage=${ttlSec}, stale-while-revalidate=600`,
        "X-AI-Summary-Cache": "miss"
      }
    });
  } catch (error) {
    console.error("ai-summary failed:", error);
    return json({ error: "AI summary unavailable", details: error.message }, { status: 500 });
  }
};
