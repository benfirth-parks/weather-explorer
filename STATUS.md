# STATUS — Rockies Weather Explorer

Last updated: 2026-11-23 · Owner: Ben Firth (Parks Canada Visitor Safety, Banff)
Master list: "AI Projects – Master List" sheet (Group: Weather, Status: Live)

## What it is
Serverless FTS360 weather dashboard for 26 Canadian Rockies stations.
Live: https://rockiesweatherdataexplorer.netlify.app (deploys from `main`).
Its sibling is the K Country site (repo `benfirth-parks/kcountry-wx-actuals`). Ben calls
the two of them "the sites that collect weather actuals", and changes often apply to both.

## Stack
- `index.html` (desktop) and `mobile.html`, with shared assets in `assets/`
- Netlify Functions in `netlify/functions/`, multi-year archive in Netlify Blobs (`rockies-weather-archive-v1`)
- Refresh layers: Netlify schedule, GitHub Actions half-hourly fallback (`.github/workflows/`), cron-job.org, inline repair
- Cached AI summary: 30 min cache, 110-word ceiling. Headline and chat box use Claude Haiku (`_claude.mjs`, env var `CLAUDE_API_KEY`), Perplexity until Dec 2026

## Long-term tool (`/long-term/`)
Web rebuild of the "FTS Data Visitor Safety v3" Power BI report (Ben, 19 Dec 2026), same archive data
(NOAA LRGS first). Page and shared rules in `long-term/assets/`, data from `/api/longterm`
(`netlify/functions/longterm.mjs`, hourly, up to 370 days) and `/api/longterm-daily` (per-season daily
summaries in Blobs store `rockies-longterm-v1`, built by the hourly `longterm-build` function at :40).
All nine Power BI tabs. Graphs smooth by range width; drag across a graph to zoom into a segment.
Linked from the main page's header ("Long-term").
Audit changes (20 Dec 2026): temp high/low fall back to the hourly mean (NOAA sends no min/max for these
stations); new snow needs a 2 cm rise in the 3 h median HS; HS jumps after a gap may grow 2.5 cm per hour of
gap; H2O 1 h capped at 30 mm; daily summaries rebuilt under `daily-v2/`. Time graphs default to stacked
panels with a "Power BI view" switch; season stacks show the past-season range and median; summary cards,
data availability strip, CSV and PNG export. Plain tab names, with the Power BI page names under them.
Feedback changes (20 Dec 2026): per-pair extra sources in `lt-pairs.js`: Bow precip from the AB Env gauge
(`fts-bowprecip`, also drawn as a duplicate HS line), Simpson precip and a second temperature line from Vermillion
Crossing, Sunshine RH from Lookout, Sunshine snow scale (SW, mm SWE) on the precip panel. HS axis snow blue, wind
class lines and wind axis purple; wind and temp lines finer (see-through on the Power BI view). Daily summaries
rebuilt under `daily-v3/`.
Second batch (20 Dec 2026): tables show temperature by station (low stn = primary, high stn = HS_2 station,
valley = Vermillion, or Boulder itself), headers name their stations; Mx dir is the direction of the max-gust
hour (no pair station sends a gust direction); legends draw a sample of each line; Vermillion temp pale pink.
Daily summaries under `daily-v4/`.
Third batch (20 Dec 2026): temperature lines are hourly means by station (high = HS_2 station, low = primary
alone via `tempLo`, valley = Vermillion or Boulder, solid pale pink); the min/max and mean lines are gone from the
time graphs. Daily summaries under `daily-v5/`.
Fourth item (Ben's feedback, 24 Dec 2026): Simpson-Vermillion season graphs take wind from Simpson Upper (`fts-simpup`, `wind` in `lt-pairs.js`) in hours Simpson Lower sends none, in place of Vermillion; temperatures unchanged. Daily summaries under `daily-v6/`.

## NOAA history backfill
`noaa-backfill` (at :00, :30, :50) walks back one UTC day at a time asking every LRGS server for older messages,
keeps the raw messages in Blobs store `rockies-noaa-history-v1` (`raw/<YYYY-MM-DD>.json`, progress in `state.json`)
and merges the decoded records into the station archive (NOAA wins, as in the hourly sync). It stops after 3 days
no server holds. Ben, 19 Dec 2026: "store the data locally, downloaded from NOAA as far back as possible".

## Open items
- Show the hourly-data table on expanded station graphs by default, with no click needed (here and on the K Country and Jasper pages).
- NOAA MADIS is under evaluation. Stay on FTS until a side-by-side validation is done.

## How to work in this repo
- Don't change working UI or behaviour unless Ben asks.
- Show the diff first, then commit to `main` and deploy. No manual pasting of files, including `.github/workflows/`.
- Keep source diagnosis and chart work separate. Confirm exact file contents before diagnosing, and never infer station IDs.
- Use free, keyless data sources over paid APIs.
- Give short, concrete, step-by-step answers.
