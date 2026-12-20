/* Colour coding taken from the Power BI report (Season TimeGraph line colours, checked 20 Dec 2026) (FTS Data Visitor Safety v3), one place for every tab.
   HS and HS_2 use each station's colour from the main Weather Explorer page so the two tools match. */
export const SERIES = {
  tempHigh:     { label: "Temp high (°C)",       color: "#702254" },
  tempLow:      { label: "Temp low (°C)",        color: "#F8019D" },
  tempAvg:      { label: "Avg temp (°C)",        color: "#B0127A" },
  tempAvg2:     { label: "Avg temp (°C)",        color: "#F5A3CF" }, // pale pink, lighter than temp low (Ben, 20 Dec 2026)
  tempUp:       { label: "Temp high station (°C)", color: "#702254" },
  tempLo:       { label: "Temp low station (°C)",  color: "#F8019D" },
  rh:           { label: "RH (%)",               color: "#6F9CC4" },
  tempRoad:     { label: "Road temp (°C)",       color: "#F899D5" },
  wspd:         { label: "Avg wind (km/h)",      color: "#77E636" },
  mxSpd:        { label: "Max wind (km/h)",      color: "#0A9500" },
  h2o1:         { label: "H2O 1 h (mm)",         color: "#EDC600" },
  h2o24:        { label: "H2O 24 h (mm)",        color: "#D37706" },
  hnFiltered:   { label: "HN filtered (cm)",     color: "#F80013" },
  hn24Filtered: { label: "HN 24 h filtered (cm)", color: "#B8000E" },
  dHs24:        { label: "ΔHS 24 h (cm)",        color: "#9FC9F0" },
  errorHs:      { label: "HS error",             color: "#8A8F94" },
  hsAlt:        { label: "HS (cm)",              color: "#1F7A8C" },
  sw:           { label: "Snow scale SWE (mm)",  color: "#2B6CB0" }
};
export const AXIS_GOLD = "#EDC600";       // the report's axis colour; no longer drawn (see below)
export const WIND_ROSE_AVG = "#2CFF10";
export const WIND_ROSE_MAX = "#079010";
/* Ben's app feedback (20 Dec 2026): the yellow HS axis and the yellow 25/40/60 km/h wind class lines
   were hard to read and looked like the yellow H2O 1 h line. The HS (cm) axis is now snow blue and the
   wind class lines and wind axis purple (the main page's wind colour), each with a light and dark shade. */
export const SNOW_AXIS = { light: "#1D4F91", dark: "#8CB8F2" };
export const WIND_REFERENCE = { light: "#6A3FC4", dark: "#B79CFF" };

export const STATION_COLOURS = {
  "fts-bowsummit": "#3daaa0", "fts-vulture": "#d19100", "fts-simplo": "#7f3fbf", "fts-simpup": "#c48b2e",
  "fts-vermillion": "#c4426b", "fts-sunshine": "#8fa42d", "fts-lookout": "#c85d2a", "fts-stanley": "#5b6bd6",
  "fts-whymper": "#4f78c4", "fts-boslo": "#c46a2e", "fts-bosup": "#9a4fbf", "fts-boulder": "#3e8f6f",
  "fts-bowprecip": "#1f7a8c"
};
export const STATION_NAMES = {
  "fts-bowsummit": "Bow Summit", "fts-vulture": "Vulture Peak", "fts-simplo": "Simpson Lower", "fts-simpup": "Simpson Upper",
  "fts-vermillion": "Vermillion Crossing", "fts-sunshine": "Sunshine Village", "fts-lookout": "Lookout", "fts-stanley": "Stanley Lower",
  "fts-whymper": "Whymper", "fts-boslo": "Bosworth Lower", "fts-bosup": "Bosworth Upper", "fts-boulder": "Boulder Creek",
  "fts-bowprecip": "Bow Summit AB Env"
};

/* Season lines on the stack tabs: 12 distinct hues, so neighbouring seasons can be told apart. */
export const SEASON_PALETTE = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2", "#edc948",
  "#b07aa1", "#ff9da7", "#9c755f", "#8cd17d", "#a0cbe8", "#d37295"];
