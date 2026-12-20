/* Colour coding taken from the Power BI report (Season TimeGraph line colours, checked 20 Dec 2026) (FTS Data Visitor Safety v3), one place for every tab.
   HS and HS_2 use each station's colour from the main Weather Explorer page so the two tools match. */
export const SERIES = {
  tempHigh:     { label: "Temp high (°C)",       color: "#702254" },
  tempLow:      { label: "Temp low (°C)",        color: "#F8019D" },
  tempAvg:      { label: "Avg temp (°C)",        color: "#B0127A" },
  rh:           { label: "RH (%)",               color: "#6F9CC4" },
  tempRoad:     { label: "Road temp (°C)",       color: "#F899D5" },
  wspd:         { label: "Avg wind (km/h)",      color: "#77E636" },
  mxSpd:        { label: "Max wind (km/h)",      color: "#0A9500" },
  h2o1:         { label: "H2O 1 h (mm)",         color: "#EDC600" },
  h2o24:        { label: "H2O 24 h (mm)",        color: "#D37706" },
  hnFiltered:   { label: "HN filtered (cm)",     color: "#F80013" },
  hn24Filtered: { label: "HN 24 h filtered (cm)", color: "#B8000E" },
  dHs24:        { label: "ΔHS 24 h (cm)",        color: "#9FC9F0" },
  errorHs:      { label: "HS error",             color: "#8A8F94" }
};
export const AXIS_GOLD = "#EDC600";       // secondary axis labels and gridlines in the report
export const WIND_ROSE_AVG = "#2CFF10";
export const WIND_ROSE_MAX = "#079010";
export const WIND_REFERENCE = "#EDC600";

export const STATION_COLOURS = {
  "fts-bowsummit": "#3daaa0", "fts-vulture": "#d19100", "fts-simplo": "#7f3fbf", "fts-simpup": "#c48b2e",
  "fts-vermillion": "#c4426b", "fts-sunshine": "#8fa42d", "fts-lookout": "#c85d2a", "fts-stanley": "#5b6bd6",
  "fts-whymper": "#4f78c4", "fts-boslo": "#c46a2e", "fts-bosup": "#9a4fbf", "fts-boulder": "#3e8f6f"
};
export const STATION_NAMES = {
  "fts-bowsummit": "Bow Summit", "fts-vulture": "Vulture Peak", "fts-simplo": "Simpson Lower", "fts-simpup": "Simpson Upper",
  "fts-vermillion": "Vermillion Crossing", "fts-sunshine": "Sunshine Village", "fts-lookout": "Lookout", "fts-stanley": "Stanley Lower",
  "fts-whymper": "Whymper", "fts-boslo": "Bosworth Lower", "fts-bosup": "Bosworth Upper", "fts-boulder": "Boulder Creek"
};

/* Season lines on the stack tabs: 12 distinct hues, so neighbouring seasons can be told apart. */
export const SEASON_PALETTE = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2", "#edc948",
  "#b07aa1", "#ff9da7", "#9c755f", "#8cd17d", "#a0cbe8", "#d37295"];
