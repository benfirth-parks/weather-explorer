/* The six station pairs of the Power BI report, mapped to the archive's station ids.
   primary: temps, wind, RH, HS, precipitation. hs2: the second depth (HS_2).
   fallback: used for temp/wind/RH in hours the primary sent none.
   Extra sources (Ben's app feedback, 20 Dec 2026):
   precip: the gauge H2O 1 h / 24 h come from, in place of the primary's (Bow Summit's precip comes from the
     AB Env station beside it; Simpson's from Vermillion Crossing Fire, added 2024, no depth sensor).
   rh: the station RH comes from (Sunshine Village has no RH sensor; Lookout does).
   temp2: a second station's mean temperature, drawn beside the pair's (Vermillion Crossing).
   hsAlt: a duplicate depth sensor, drawn as its own line (the AB Env station at Bow Summit).
   valley: the primary is itself a valley-bottom station (Boulder); temp2 is the pair's valley station.
   Tables (Ben, 20 Dec 2026, second batch): temp low = the low station, temp high = the high (HS_2)
   station, temp valley = the valley-bottom station.
   snowScale: the primary's snow scale (Sunshine's AB Env "SW", water equivalent in mm).
   wind: the station wind comes from in hours the primary sent none, in place of the fallback (Ben, 24 Dec 2026:
     Simpson Upper's wind, not Vermillion's; Simpson Lower sends no wind). Temperature and RH still use the fallback.
   To confirm with Ben against the Azure table names (Phase 1 PR). */
export const PAIRS = [
  { id: "bow-vulture",        name: "Bow-Vulture",        primary: "fts-bowsummit", hs2: "fts-vulture", fallback: "fts-vulture", precip: "fts-bowprecip", hsAlt: "fts-bowprecip" },
  { id: "simpson-vermillion", name: "Simpson-Vermillion", primary: "fts-simplo",    hs2: "fts-simpup",  fallback: "fts-vermillion", precip: "fts-vermillion", temp2: "fts-vermillion", wind: "fts-simpup" },
  { id: "sunshine-lookout",   name: "Sunshine-Lookout",   primary: "fts-sunshine",  hs2: "fts-lookout", fallback: "fts-lookout", rh: "fts-lookout", snowScale: true },
  { id: "stanley-whymper",    name: "Stanley-Whymper",    primary: "fts-stanley",   hs2: "fts-whymper", fallback: "fts-whymper" },
  { id: "bosworth",           name: "Bosworth",           primary: "fts-boslo",     hs2: "fts-bosup",   fallback: "fts-bosup" },
  { id: "boulder",            name: "Boulder",            primary: "fts-boulder",   hs2: null,          fallback: null, valley: true }
];
export const pairById = (id) => PAIRS.find((p) => p.id === id) || null;
export const pairStations = (p) => [p.primary, p.hs2, p.fallback, p.precip, p.rh, p.temp2, p.hsAlt, p.wind].filter((x, i, a) => x && a.indexOf(x) === i);
