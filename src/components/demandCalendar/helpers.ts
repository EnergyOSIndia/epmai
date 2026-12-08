// Self-contained pure helpers extracted from DemandCalendar.tsx (refactor Step 7):
// box-plot statistics, season classification, number/colour formatting, stacked
// bands, and SVG/tooltip fragments. These carry the calendar's analytical and
// formatting logic and have no dependency on the component or its local state,
// so they move out verbatim and are unit-tested in helpers.test.ts. The React
// sub-components and the state-coupled tooltip builders stay in DemandCalendar.tsx.
import type { Geom } from "@/lib/chartMath";

export const cssv = (n: string) => `var(${n})`;
export const fmt = (n: number) => Math.round(n).toLocaleString("en-IN");
export const kf = (v: number) => (Math.abs(v) >= 1000 ? (v / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 }) + "k" : fmt(v));

/** Cumulative stacked bands over a set of 96-block series: positives stack up
 *  (pT), negatives down (nT); each kept layer records its band's start/end. */
export function stacks(S: number[][], off: Set<number>) {
  const pT = new Array(96).fill(0), nT = new Array(96).fill(0);
  const L: { k: number; p: [number[], number[]]; n: [number[], number[]] }[] = [];
  S.forEach((a, k) => {
    if (off.has(k)) return;
    const p0 = pT.slice(), n0 = nT.slice();
    a.forEach((v, b) => { if (v > 0) pT[b] += v; else nT[b] += v; });
    L.push({ k, p: [p0, pT.slice()], n: [n0, nT.slice()] });
  });
  return { L, pT, nT };
}

/** SVG path filling the area under a 96-block series down to the baseline. */
export const fillToZero = (a: number[], g: Geom) => {
  let d = "M" + g.x(0) + "," + g.y(0);
  a.forEach((v, b) => (d += "L" + g.x(b) + "," + g.y(v)));
  return d + "L" + g.x(95) + "," + g.y(0) + "Z";
};

/** The shared tooltip tail: total supply, demand met, and the surplus/deficit. */
export const tail = (av: number, dem: number) => {
  const s = av - dem;
  return `<div class="r"><span>Total supply (DC)</span><b>${fmt(av)}</b></div>` +
    `<div class="r"><span>Demand met</span><b>${fmt(dem)}</b></div>` +
    `<div class="r"><span>${s < 0 ? "Deficit" : "Surplus"}</span><b class="${s < 0 ? "neg" : "pos"}">${s < 0 ? "" : "+"}${fmt(s)}</b></div>`;
};

export type BoxStats = { min: number; q1: number; med: number; q3: number; max: number };

/** Five-number summary (min / Q1 / median / Q3 / max) with linear interpolation. */
export function calcBoxStats(arr: number[]): BoxStats {
  const sorted = [...arr].sort((a, b) => a - b);
  const n = sorted.length;
  const quantile = (q: number) => {
    const pos = (n - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
  };
  return {
    min: sorted[0],
    q1: quantile(0.25),
    med: quantile(0.5),
    q3: quantile(0.75),
    max: sorted[n - 1],
  };
}

// `from`/`to` (YYYY-MM-DD) are set for seasons from the season API; the fixed list goes by month.
export type SeasonDef = { name: string; label: string; months: number[]; from?: string; to?: string };

/** Calendar months (1–12) a season's date range touches. */
export function seasonMonths(from: string, to: string): number[] {
  const out: number[] = [];
  let y = +from.slice(0, 4), m = +from.slice(5, 7);
  const ey = +to.slice(0, 4), em = +to.slice(5, 7);
  while (y < ey || (y === ey && m <= em)) { if (!out.includes(m)) out.push(m); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

export const seasonOf = (defs: SeasonDef[], ds: string) =>
  defs.find((s) => (s.from && s.to ? ds >= s.from && ds <= s.to : s.months.includes(+ds.slice(5, 7))));

export const SEASONS_DEF: SeasonDef[] = [
  { name: "Winter", label: "Jan – Feb", months: [1, 2] },
  { name: "Spring Onset", label: "Mar", months: [3] },
  { name: "Summer Peak", label: "Apr – May", months: [4, 5] },
  { name: "SW Monsoon Onset", label: "Jun", months: [6] },
  { name: "SW Monsoon", label: "Jul – Aug", months: [7, 8] },
  { name: "Monsoon Retreat", label: "Sep", months: [9] },
  { name: "Post-Monsoon", label: "Oct", months: [10] },
  { name: "NE Monsoon", label: "Nov", months: [11] },
  { name: "Late Winter", label: "Dec", months: [12] },
];

/** Parse a #rgb or #rrggbb colour to an [r, g, b] triple. */
export function hx(c: string): [number, number, number] {
  c = c.trim();
  if (c[0] === "#" && c.length === 4) c = "#" + [...c.slice(1)].map((x) => x + x).join("");
  return [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16)) as [number, number, number];
}

/** Surplus / deficit heat colours are the shared legend colours (Theme → Legends). */
const LG_OF: Record<string, string> = { "--dc-surhi": "--lg-surplus", "--dc-defhi": "--lg-deficit", "--dc-def": "--lg-deficit", "--dc-sur": "--lg-surplus" };

export function cvFallback(n: string) {
  // --dc-* live on .dc-root, so read on <html> they come back empty: use the legend colour.
  const lg = LG_OF[n] && typeof document !== "undefined" ? getComputedStyle(document.documentElement).getPropertyValue(LG_OF[n]).trim() : "";
  if (lg) return lg;
  // last-ditch defaults if a CSS var reads empty (shouldn't happen once mounted)
  return ({ "--dc-mid": "#f0efec", "--dc-surhi": "#184f95", "--dc-defhi": "#a61e1e", "--dc-text": "#111", "--dc-text2": "#555", "--dc-muted": "#888", "--dc-surface": "#fff", "--dc-grid": "#eee", "--dc-def": "#e34948" } as Record<string, string>)[n] || "#999";
}
