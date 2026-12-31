// One colour per chart legend key, shared by every chart on the dashboard.
//
// Charts never hard-code a series colour: they call `lg("actual")`, which returns the CSS variable
// `var(--lg-actual)`. <LegendColorsProvider> writes the variables on <html> for the active light /
// dark mode, so changing a colour on the Legend colours page repaints every chart at once.
//
// Defaults were picked so that series drawn together on one chart stay apart: lines that sit on
// top of bars or stacked areas are dark and saturated, bars and areas are lighter. Each key has a
// light-mode and a dark-mode colour (dark ones are brighter so they read on a dark card).

export type LegendGroupId =
  | "demand" | "weather" | "market" | "supply" | "zone" | "exchange"
  | "sources" | "consumers" | "venues" | "network" | "trading" | "costs" | "schedule" | "plants" | "ovTrade" | "ovMarket"
  | "compare" | "periods" | "general" | "seasonYears" | "stackPalette" | "linePalette";

export type Mark = "line" | "dash" | "bar" | "area" | "stack";

export const LEGEND_GROUPS: { id: LegendGroupId; name: string; note?: string }[] = [
  { id: "demand", name: "Demand forecast" },
  { id: "weather", name: "Weather" },
  { id: "market", name: "Market" },
  { id: "supply", name: "Supply" },
  { id: "zone", name: "Zone-wise" },
  { id: "exchange", name: "Exchange desk" },
  { id: "sources", name: "Supply sources & technology" },
  { id: "consumers", name: "Consumer categories" },
  { id: "venues", name: "Exchanges & trading venues" },
  { id: "network", name: "Network & drawal" },
  { id: "trading", name: "RTM bids & demand response" },
  { id: "costs", name: "Power purchase cost" },
  { id: "schedule", name: "Schedule deviation & savings" },
  { id: "plants", name: "Plant DC vs SG" },
  { id: "ovTrade", name: "Overview · exchange trades", note: "Demand Supply chart on the Intra-day Overview: IEX buy / sell volumes." },
  { id: "ovMarket", name: "Overview · market watch", note: "Market Watch (IEX) chart on the Intra-day Overview." },
  { id: "compare", name: "Comparison & distribution" },
  { id: "periods", name: "Day periods" },
  { id: "general", name: "General bars & status", note: "Single-series bars, the highlighted (current) item against the others, and good / watch / bad status bars." },
  { id: "seasonYears", name: "Demand Analytics · season bars", note: "Colours, in order, for the years of the Season Average Demand chart and the Total Demand treemaps (Demand Analytics; seven for the days of a week)." },
  { id: "stackPalette", name: "Stacked series palette", note: "Colours, in order, for stacked series whose names come from the data (supply categories, plants, variable-cost bands)." },
  { id: "linePalette", name: "Line series palette", note: "Colours, in order, for line series whose names come from the data (load-grid groups, one line per day)." },
];

// [key, label, group, mark, light, dark, used in]
const DEFS = [
  ["actual", "Actual (MW)", "demand", "line", "#E11D48", "#FF6B6B", "Demand forecast, Forecast accuracy, overview charts"],
  ["udm", "UDM (MW)", "demand", "line", "#A16207", "#FACC15", "Demand forecast"],
  ["systemForecast", "System Forecast (MW)", "demand", "line", "#1C7ED6", "#4DABF7", "Demand forecast, Forecast accuracy, Tune-up, overview and drill-down charts"],
  ["manualForecast", "Manual Forecast (MW)", "demand", "line", "#F76707", "#FF922B", "Demand forecast, Tune-up"],
  ["revisedForecast", "Revised forecast", "demand", "line", "#5C940D", "#94D82D", "Demand intraday overview"],
  ["forecastBand", "Likely range (P10–P90)", "demand", "area", "#74C0FC", "#A5D8FF", "Demand overview and drill-down bands, sparklines"],
  ["preview", "Preview (unsaved)", "demand", "dash", "#7048E8", "#9775FA", "Tune-up"],
  ["rostering", "Rostering", "demand", "dash", "#A61E4D", "#F06595", "Demand forecast, Forecast accuracy, Supply"],
  ["systemMape", "System MAPE %", "demand", "bar", "#2F9E44", "#51CF66", "Demand forecast, Forecast accuracy"],
  ["manualMape", "Manual MAPE %", "demand", "bar", "#0C8599", "#3BC9DB", "Demand forecast"],

  ["temperature", "Temperature", "weather", "line", "#E8590C", "#FF8A4C", "Weather card, Tune-up weather"],
  ["feelsLike", "Temperature Feels Like", "weather", "line", "#C98A00", "#FFD43B", "Weather card, Tune-up weather"],
  ["humidity", "Humidity", "weather", "dash", "#862E9C", "#DA77F2", "Weather card, Tune-up weather"],
  ["wind", "Wind", "weather", "line", "#3B5BDB", "#748FFC", "Weather card, Tune-up weather"],
  ["windGust", "Wind Gust", "weather", "dash", "#1098AD", "#66D9E8", "Weather card, Tune-up weather"],
  ["dewPoint", "Dew Point", "weather", "dash", "#099268", "#38D9A9", "Weather card"],
  ["windBar", "Wind (bars)", "weather", "bar", "#4FC3E8", "#4DABF7", "Overview weather chart: wind bars"],
  ["cloudCover", "Cloud Cover", "weather", "line", "#5C677D", "#ADB5BD", "Tune-up weather"],
  ["forecastAhead", "Forecast ahead (shading)", "weather", "area", "#BAC8FF", "#364FC7", "Weather card: hours still to come"],

  ["buy", "Buy", "market", "bar", "#2B8A3E", "#69DB7C", "Market detail, bid volumes, buy/sell bars"],
  ["sell", "Sell", "market", "bar", "#F03E3E", "#FF8787", "Market detail, bid volumes, buy/sell bars"],
  ["mcp", "MCP", "market", "line", "#212529", "#E9ECEF", "Market detail, Market intelligence price forecast"],
  ["acp", "ACP", "market", "line", "#E67700", "#FFC078", "Market detail, Trading desk"],
  ["acv", "ACV", "market", "line", "#1971C2", "#74C0FC", "Market detail"],
  ["mcv", "MCV", "market", "dash", "#9C36B5", "#DA77F2", "Market detail, Market intelligence volume"],
  ["bidded", "Bidded", "market", "bar", "#12B886", "#63E6BE", "Trading desk"],
  ["traded", "Traded", "market", "bar", "#7950F2", "#B197FC", "Trading desk"],
  ["forecastPrice", "Forecast price", "market", "line", "#D6336C", "#F783AC", "Trade overview (RTM/DAM forecast, expected price, PPA tariff)"],
  ["priceBand", "P10 / P90 price", "market", "dash", "#868E96", "#ADB5BD", "Market intelligence price band"],

  ["supplyDemand", "Demand", "supply", "line", "#C92A2A", "#FA5252", "Supply day charts, overview demand lines, calendars"],
  ["demandMet", "Demand met", "supply", "area", "#748FFC", "#5C7CFA", "Demand calendar, week grid"],
  ["sg", "SG", "supply", "bar", "#339AF0", "#4DABF7", "Supply plants chart"],
  ["cumulative", "Cumulative", "supply", "bar", "#FFA94D", "#FFC078", "Supply plants chart"],

  ["zoneEast", "East Discom Forecast", "zone", "area", "#1971C2", "#4DABF7", "Zone-wise demand"],
  ["zoneWest", "West Discom Forecast", "zone", "area", "#E8A100", "#FFD43B", "Zone-wise demand"],
  ["zoneCentral", "Central Discom Forecast", "zone", "area", "#2F9E44", "#69DB7C", "Zone-wise demand"],

  ["deskForecast", "Forecast", "exchange", "dash", "#0C8599", "#3BC9DB", "Trading desk, RTM single bid"],
  ["totalSupply", "Total Supply", "exchange", "line", "#364FC7", "#748FFC", "Trading desk, RTM single bid"],
  ["surplus", "Surplus", "exchange", "bar", "#2B8A3E", "#69DB7C", "Trading desk, RTM single bid, gap charts, calendars"],
  ["deficit", "Deficit", "exchange", "bar", "#E03131", "#FF8787", "Trading desk, RTM single bid, gap charts, calendars"],

  ["stateThermal", "State thermal", "sources", "stack", "#A0785A", "#C8A486", "Supply source stack, source breakdowns"],
  ["thermal", "Thermal", "sources", "stack", "#495057", "#CED4DA", "Supply by technology"],
  ["isgs", "ISGS (central)", "sources", "stack", "#3D6FA6", "#5A8FCC", "Supply source stack, source breakdowns"],
  ["ipp", "IPP / PPA", "sources", "stack", "#8C7FB8", "#A79CD2", "Supply source stack, source breakdowns"],
  ["nuclear", "Nuclear", "sources", "stack", "#C2255C", "#F06595", "Supply by technology"],
  ["hydro", "Hydro", "sources", "stack", "#1098AD", "#3BC9DB", "Supply source stack, technology, RE availability"],
  ["windGen", "Wind generation", "sources", "stack", "#37B24D", "#69DB7C", "Supply source stack, technology, RE report"],
  ["solar", "Solar", "sources", "stack", "#F59F00", "#FCC419", "Supply source stack, technology, RE report"],
  ["storage", "Storage (BESS/PSP)", "sources", "stack", "#AE3EC9", "#E599F7", "Long-term supply stack"],

  ["domestic", "Domestic", "consumers", "bar", "#1971C2", "#74C0FC", "Demand by consumer category"],
  ["agriculture", "Agriculture", "consumers", "bar", "#2F9E44", "#8CE99A", "Demand by consumer category"],
  ["industrial", "Industrial", "consumers", "bar", "#495057", "#CED4DA", "Demand by consumer category"],
  ["commercial", "Commercial", "consumers", "bar", "#F59F00", "#FFD43B", "Demand by consumer category"],
  ["publicOthers", "Public / others", "consumers", "bar", "#9C36B5", "#DA77F2", "Demand by consumer category"],

  ["iex", "IEX", "venues", "bar", "#1864AB", "#74C0FC", "Venue mix, exchange share"],
  ["pxil", "PXIL", "venues", "bar", "#2B8A3E", "#8CE99A", "Venue mix, exchange share"],
  ["hpx", "HPX", "venues", "bar", "#E67700", "#FFC078", "Venue mix, exchange share"],
  ["deep", "DEEP", "venues", "bar", "#6741D9", "#B197FC", "Venue mix"],
  ["banking", "Banking", "venues", "bar", "#0C8599", "#66D9E8", "Venue mix"],
  ["tbcbPpa", "TBCB PPA", "venues", "bar", "#C2255C", "#F783AC", "Venue mix"],
  ["bilateral", "Bilateral", "venues", "bar", "#5C677D", "#ADB5BD", "Venue mix"],
  ["amiFeeder", "AMI feeder control", "venues", "bar", "#82C91E", "#C0EB75", "Venue mix (demand response)"],

  ["drawal", "Drawal", "network", "line", "#1971C2", "#74C0FC", "Network overview"],
  ["gnaLimit", "GNA limit", "network", "dash", "#C92A2A", "#FF8787", "Network overview"],
  ["available", "Available (DC + RTM)", "network", "line", "#2B8A3E", "#69DB7C", "Supply real-time"],
  ["scheduledDrawal", "Scheduled drawal", "network", "line", "#E67700", "#FFC078", "Supply real-time"],
  ["actualDrawal", "Actual drawal", "network", "dash", "#212529", "#E9ECEF", "Supply / Network real-time"],

  ["singleBidQty", "Single Bid Qty", "trading", "bar", "#C92A2A", "#FF8787", "RTM single bid"],
  ["blockBidQty", "Block Bid Qty", "trading", "bar", "#1971C2", "#74C0FC", "RTM single bid"],
  ["reserved", "Reserved", "trading", "bar", "#F59F00", "#FFD43B", "RTM single bid"],
  ["rtmBid", "RTM-Bid", "trading", "bar", "#166534", "#51CF66", "RTM single bid"],
  ["curtailment", "Curtailment achieved", "trading", "bar", "#0CA678", "#63E6BE", "Demand response"],
  ["drTarget", "DR target", "trading", "dash", "#E8590C", "#FFA94D", "Demand response"],

  ["fixedTransmission", "Fixed + transmission", "costs", "stack", "#868E96", "#ADB5BD", "Analytics cost stack and drill-down"],
  ["ownGeneration", "Own generation", "costs", "stack", "#1971C2", "#74C0FC", "Analytics cost stack and drill-down"],
  ["marketPurchase", "Market purchase", "costs", "stack", "#7048E8", "#B197FC", "Analytics cost stack and drill-down"],
  ["dsmCharge", "DSM charge", "costs", "stack", "#E03131", "#FF8787", "Analytics cost stack and drill-down"],
  ["saleRevenue", "Sale revenue", "costs", "bar", "#2F9E44", "#69DB7C", "Analytics drill-down"],
  ["avgCost", "Avg cost ₹/kWh", "costs", "line", "#E8590C", "#FFA94D", "Analytics cost, ₹/kWh compare"],
  ["arr", "ARR", "costs", "dash", "#212529", "#E9ECEF", "Analytics cost rate"],

  ["aboveSchedule", "Above schedule", "schedule", "bar", "#E03131", "#FF8787", "Schedule gap, DSM deviation"],
  ["belowSchedule", "Below schedule", "schedule", "bar", "#1C7ED6", "#74C0FC", "Schedule gap, DSM deviation"],
  ["dsmBand", "±150 MW band", "schedule", "dash", "#E67700", "#FFC078", "DSM report"],
  ["saving", "Saving", "schedule", "bar", "#2B8A3E", "#69DB7C", "Savings, profit charts"],
  ["loss", "Loss", "schedule", "bar", "#862E9C", "#E599F7", "Savings, profit charts"],

  ["rtmBuy", "RTM Buy", "ovTrade", "bar", "#2F9E44", "#8CE99A", "Intra-day Overview demand supply"],
  ["rtmSell", "RTM Sell", "ovTrade", "bar", "#E8590C", "#FFA94D", "Intra-day Overview demand supply"],
  ["damBuy", "DAM Buy", "ovTrade", "bar", "#0B7285", "#3BC9DB", "Intra-day Overview demand supply"],
  ["damSell", "DAM Sell", "ovTrade", "bar", "#C2255C", "#F783AC", "Intra-day Overview demand supply"],

  ["damMcv", "DAM MCV", "ovMarket", "area", "#4DABF7", "#339AF0", "Intra-day Overview market watch"],
  ["rtmMcv", "RTM MCV", "ovMarket", "bar", "#F59F00", "#FCC419", "Intra-day Overview market watch"],
  ["damMcp", "DAM MCP", "ovMarket", "line", "#C92A2A", "#FF6B6B", "Intra-day Overview market watch"],
  ["rtmMcp", "RTM MCP", "ovMarket", "dash", "#2B8A3E", "#69DB7C", "Intra-day Overview market watch"],

  ["plantDc", "DC (declared capacity)", "plants", "line", "#1C7ED6", "#74C0FC", "Plant DC vs SG"],
  ["optimizedSg", "Optimized SG", "plants", "line", "#F08C00", "#FFC078", "Plant DC vs SG"],
  ["actualSg", "Actual SG", "plants", "dash", "#5C677D", "#ADB5BD", "Plant DC vs SG"],
  ["curtailmentZone", "Curtailment", "plants", "area", "#FA5252", "#FF8787", "Plant DC vs SG"],

  ["period1", "Period 1", "compare", "dash", "#1971C2", "#74C0FC", "Command-centre demand compare"],
  ["period2", "Period 2", "compare", "dash", "#E67700", "#FFC078", "Command-centre demand compare"],
  ["higher", "Higher", "compare", "area", "#2F9E44", "#69DB7C", "Command-centre demand compare"],
  ["lower", "Lower", "compare", "area", "#E03131", "#FF8787", "Command-centre demand compare"],
  ["distribution", "Distribution (box, day profiles)", "compare", "area", "#0C8599", "#3BC9DB", "Season boxes, load grid, year view"],
  ["median", "Median", "compare", "line", "#9C36B5", "#E599F7", "Season boxes, load grid, year view"],

  ["night", "Night (00–06)", "periods", "bar", "#343A40", "#DEE2E6", "Period breakdown"],
  ["morningRamp", "Morning Ramp (06–12)", "periods", "bar", "#1C7ED6", "#74C0FC", "Period breakdown"],
  ["afternoon", "Afternoon (12–18)", "periods", "bar", "#F76707", "#FFA94D", "Period breakdown"],
  ["eveningPeak", "Evening Peak (18–24)", "periods", "bar", "#E03131", "#FF8787", "Period breakdown"],

  ["barDefault", "Bars (single series)", "general", "bar", "#0C8599", "#3BC9DB", "Breakdown bars, zone bars, error buckets"],
  ["highlighted", "Highlighted (current)", "general", "bar", "#1C7ED6", "#74C0FC", "Current horizon / selected item in bar lists"],
  ["otherItems", "Other items", "general", "bar", "#ADB5BD", "#5C677D", "Non-highlighted items in bar lists"],
  ["statusGood", "Good", "general", "bar", "#2F9E44", "#69DB7C", "Meters, PLF, variance"],
  ["statusWatch", "Watch", "general", "bar", "#E67700", "#FFC078", "Meters, PLF"],
  ["statusBad", "Over / bad", "general", "bar", "#E03131", "#FF8787", "Merit order (above market price), variance"],

  ["stack1", "Stack 1", "stackPalette", "stack", "#93C5FD", "#3D5F88", "Dynamic stacked series"],
  ["stack2", "Stack 2", "stackPalette", "stack", "#F7B89C", "#86533F", "Dynamic stacked series"],
  ["stack3", "Stack 3", "stackPalette", "stack", "#94DCC1", "#2F6B56", "Dynamic stacked series"],
  ["stack4", "Stack 4", "stackPalette", "stack", "#F6D37F", "#7F6429", "Dynamic stacked series"],
  ["stack5", "Stack 5", "stackPalette", "stack", "#C4B5FD", "#5B5391", "Dynamic stacked series"],
  ["stack6", "Stack 6", "stackPalette", "stack", "#9FD29F", "#3B6B3B", "Dynamic stacked series"],
  ["stack7", "Stack 7", "stackPalette", "stack", "#F4BDD2", "#7F4A60", "Dynamic stacked series"],
  ["stack8", "Stack 8", "stackPalette", "stack", "#67E8F9", "#1F6F7A", "Dynamic stacked series"],
  ["stack9", "Stack 9", "stackPalette", "stack", "#64748B", "#94A3B8", "Dynamic stacked series"],
  ["stack10", "Stack 10", "stackPalette", "stack", "#FCA5A5", "#8A4747", "Dynamic stacked series"],
  ["stack11", "Stack 11", "stackPalette", "stack", "#BEF264", "#55702A", "Dynamic stacked series"],
  ["stack12", "Stack 12", "stackPalette", "stack", "#F0ABFC", "#7A4C80", "Dynamic stacked series"],

  ["seasonYear1", "Soft Blue", "seasonYears", "bar", "#8DBCEB", "#8DBCEB", "Demand Analytics · Season Average Demand"],
  ["seasonYear2", "Mint Green", "seasonYears", "bar", "#83C9B7", "#83C9B7", "Demand Analytics · Season Average Demand"],
  ["seasonYear3", "Peach Orange", "seasonYears", "bar", "#F2B879", "#F2B879", "Demand Analytics · Season Average Demand"],
  ["seasonYear4", "Lavender Purple", "seasonYears", "bar", "#B7A0E8", "#B7A0E8", "Demand Analytics · Season Average Demand"],
  ["seasonYear5", "Dusty Rose", "seasonYears", "bar", "#E89AAE", "#E89AAE", "Demand Analytics · Season Average Demand"],
  ["seasonYear6", "Soft Teal", "seasonYears", "bar", "#80B9C2", "#80B9C2", "Demand Analytics · Season Average Demand"],
  ["seasonYear7", "Sage Olive", "seasonYears", "bar", "#9FB36A", "#9FB36A", "Demand Analytics · Week ahead (7th day)"],

  ["line1", "Line 1", "linePalette", "line", "#0D9488", "#2DD4BF", "Dynamic line series"],
  ["line2", "Line 2", "linePalette", "line", "#2563EB", "#60A5FA", "Dynamic line series"],
  ["line3", "Line 3", "linePalette", "line", "#16A34A", "#4ADE80", "Dynamic line series"],
  ["line4", "Line 4", "linePalette", "line", "#EA580C", "#FB923C", "Dynamic line series"],
  ["line5", "Line 5", "linePalette", "line", "#DB2777", "#F472B6", "Dynamic line series"],
  ["line6", "Line 6", "linePalette", "line", "#7C3AED", "#A78BFA", "Dynamic line series"],
  ["line7", "Line 7", "linePalette", "line", "#0891B2", "#22D3EE", "Dynamic line series"],
  ["line8", "Line 8", "linePalette", "line", "#CA8A04", "#FACC15", "Dynamic line series"],
  ["line9", "Line 9", "linePalette", "line", "#DC2626", "#F87171", "Dynamic line series"],
  ["line10", "Line 10", "linePalette", "line", "#4F46E5", "#818CF8", "Dynamic line series"],
  ["line11", "Line 11", "linePalette", "line", "#65A30D", "#A3E635", "Dynamic line series"],
  ["line12", "Line 12", "linePalette", "line", "#9333EA", "#C084FC", "Dynamic line series"],
] as const satisfies readonly (readonly [string, string, LegendGroupId, Mark, string, string, string])[];

export type LegendKey = (typeof DEFS)[number][0];

export type ModeColors = { light: string; dark: string };
export type LegendDef = ModeColors & {
  key: LegendKey;
  label: string;
  group: LegendGroupId;
  /** How the series is usually drawn: decides the preview and how strict the visibility check is. */
  mark: Mark;
  /** Where the series shows up, for the Legend colours page. */
  usedIn: string;
};

export const LEGENDS: LegendDef[] = DEFS.map(([key, label, group, mark, light, dark, usedIn]) => ({ key, label, group, mark, light, dark, usedIn }));

/** Palettes for series whose names come from the data: slot i (0-based), wrapping round. */
const STACK_KEYS = DEFS.filter((d) => d[2] === "stackPalette").map((d) => d[0]) as LegendKey[];
const LINE_KEYS = DEFS.filter((d) => d[2] === "linePalette").map((d) => d[0]) as LegendKey[];
export const stackKey = (i: number) => STACK_KEYS[((i % STACK_KEYS.length) + STACK_KEYS.length) % STACK_KEYS.length];
export const lineKey = (i: number) => LINE_KEYS[((i % LINE_KEYS.length) + LINE_KEYS.length) % LINE_KEYS.length];
export const lgStack = (i: number) => lg(stackKey(i));
export const lgLine = (i: number) => lg(lineKey(i));

export const LEGEND_BY_KEY = Object.fromEntries(LEGENDS.map((l) => [l.key, l])) as Record<LegendKey, LegendDef>;
export const isLegendKey = (k: unknown): k is LegendKey => typeof k === "string" && k in LEGEND_BY_KEY;

/** The CSS variable name for a key: actual → --lg-actual. */
export const lgVar = (k: LegendKey) => `--lg-${k}`;
/** A key's colour as a CSS value. Use it for every series colour: stroke, fill, legend dot, tooltip. */
export const lg = (k: LegendKey) => `var(${lgVar(k)})`;

/** User choices: only the keys / modes they changed. Same shape the settings API will return. */
export type LegendOverrides = Partial<Record<LegendKey, Partial<ModeColors>>>;

export const colorOf = (k: LegendKey, dark: boolean, o: LegendOverrides = {}) =>
  (dark ? o[k]?.dark : o[k]?.light) ?? (dark ? LEGEND_BY_KEY[k].dark : LEGEND_BY_KEY[k].light);

// ── Visibility checks (Legend colours page) ──────────────────────────────────────────────────
const hexRgb = (h: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]: [number, number, number]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/** WCAG contrast ratio between two hex colours (1–21). */
export function contrast(a: string, b: string): number {
  const x = hexRgb(a), y = hexRgb(b);
  if (!x || !y) return 21;
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/** Perceptual distance (CIE76 ΔE in Lab). Below ~20 two series are easy to mix up. */
const LAB = new Map<string, number[]>();
export function deltaE(a: string, b: string): number {
  const toLab = (h: string) => {
    const hit = LAB.get(h);
    if (hit) return hit;
    const lab = toLabRaw(h);
    LAB.set(h, lab);
    return lab;
  };
  const toLabRaw = (h: string) => {
    const c = hexRgb(h);
    if (!c) return [0, 0, 0];
    const [r, g, bl] = c.map(lin);
    const X = (r * 0.4124 + g * 0.3576 + bl * 0.1805) / 0.95047;
    const Y = r * 0.2126 + g * 0.7152 + bl * 0.0722;
    const Z = (r * 0.0193 + g * 0.1192 + bl * 0.9505) / 1.08883;
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
  };
  const p = toLab(a), q = toLab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Card backgrounds the check measures against (light card, dark card). */
export const CARD_BG = { light: "#FFFFFF", dark: "#1A2332" };

export type Warning = { key: LegendKey; mode: "light" | "dark"; text: string };

/** Problems that would make a series hard to see: too little contrast with the card, or too close
 *  to another series of the same group (those share charts). */
export function visibilityWarnings(o: LegendOverrides): Warning[] {
  const out: Warning[] = [];
  for (const mode of ["light", "dark"] as const) {
    const dark = mode === "dark";
    for (const l of LEGENDS) {
      const c = colorOf(l.key, dark, o);
      const min = l.mark === "stack" ? 1.15 : l.mark === "bar" || l.mark === "area" ? 1.6 : 2.4;
      const cr = contrast(c, CARD_BG[mode]);
      if (cr < min) out.push({ key: l.key, mode, text: `Low contrast with the ${mode} background (${cr.toFixed(1)}:1)` });
      // Palettes hand out their colours in order (the season bars too: one per year, side by side).
      const palette = l.group === "stackPalette" || l.group === "linePalette" || l.group === "seasonYears";
      const peers = LEGENDS.filter((m) => m.group === l.group);
      for (const m of peers) {
        if (m.key <= l.key) continue;
        // Palette slots are used in order, so only neighbours share a chart for sure.
        if (palette && Math.abs(peers.indexOf(m) - peers.indexOf(l)) !== 1) continue;
        const d = deltaE(c, colorOf(m.key, dark, o));
        if (d < 18) out.push({ key: l.key, mode, text: `Hard to tell apart from “${m.label}” (ΔE ${d.toFixed(0)})` });
      }
    }
  }
  return out;
}

/** Replace var(--x) with the value it has right now: for SVG exported as an image, where CSS
 *  variables no longer resolve. */
export function resolveCssVars(s: string): string {
  const cs = getComputedStyle(document.documentElement);
  return s.replace(/var\((--[\w-]+)\)/g, (m, n: string) => cs.getPropertyValue(n).trim() || m);
}

// ── Series named by the data ────────────────────────────────────────────────────────────────
// Stacks and lines whose names come from the data (supply categories, technologies, plants…)
// keep a fixed series' colour when the name is one (Hydro, Solar, IEX, Domestic…), else take the
// next palette slot. So "Solar" is the same yellow in the source stack and the technology stack.
const NAMED_GROUPS: LegendGroupId[] = ["sources", "consumers", "venues"];
const NAME_ALIASES: Record<string, LegendKey> = {
  wind: "windGen", state: "stateThermal", isgs: "isgs", ipp: "ipp", "iex tam": "iex", "pxil tam": "pxil",
  coal: "thermal", gas: "thermal", re: "solar",
};
export function namedKey(name: string): LegendKey | undefined {
  const n = name.trim().toLowerCase();
  if (NAME_ALIASES[n]) return NAME_ALIASES[n];
  return LEGENDS.find((l) => NAMED_GROUPS.includes(l.group) && l.label.toLowerCase() === n)?.key;
}
/** Colour for a stacked series named by the data: its fixed colour if it has one, else slot i. */
export const stackColor = (name: string, i: number) => lg(namedKey(name) ?? stackKey(i));
/** Colour for a line series named by the data: its fixed colour if it has one, else slot i. */
export const lineColor = (name: string, i: number) => lg(namedKey(name) ?? lineKey(i));
