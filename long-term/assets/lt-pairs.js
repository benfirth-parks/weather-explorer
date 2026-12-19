/* The six station pairs of the Power BI report, mapped to the archive's station ids.
   primary: temps, wind, RH, HS, precipitation. hs2: the second depth (HS_2).
   fallback: used for temp/wind/RH in hours the primary sent none.
   To confirm with Ben against the Azure table names (Phase 1 PR). */
export const PAIRS = [
  { id: "bow-vulture",        name: "Bow-Vulture",        primary: "fts-bowsummit", hs2: "fts-vulture", fallback: "fts-vulture" },
  { id: "simpson-vermillion", name: "Simpson-Vermillion", primary: "fts-simplo",    hs2: "fts-simpup",  fallback: "fts-vermillion" },
  { id: "sunshine-lookout",   name: "Sunshine-Lookout",   primary: "fts-sunshine",  hs2: "fts-lookout", fallback: "fts-lookout" },
  { id: "stanley-whymper",    name: "Stanley-Whymper",    primary: "fts-stanley",   hs2: "fts-whymper", fallback: "fts-whymper" },
  { id: "bosworth",           name: "Bosworth",           primary: "fts-boslo",     hs2: "fts-bosup",   fallback: "fts-bosup" },
  { id: "boulder",            name: "Boulder",            primary: "fts-boulder",   hs2: null,          fallback: null }
];
export const pairById = (id) => PAIRS.find((p) => p.id === id) || null;
export const pairStations = (p) => [p.primary, p.hs2, p.fallback].filter((x, i, a) => x && a.indexOf(x) === i);
