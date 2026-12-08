// Guards the shared legend colours (Theme → Legends):
//  1. the registry itself is sound and its defaults stay readable on charts;
//  2. no chart gives a legend series its own colour. Every series listed in legendColors.ts must
//     take its colour from lg("<key>") (or "lg:<key>" in chart specs), so it looks the same on
//     every page and follows the user's choices. A new chart that hard-codes one fails here.
import { describe, expect, it } from "vitest";
import { LEGENDS, LEGEND_GROUPS, LEGEND_BY_KEY, lg, visibilityWarnings, contrast, deltaE } from "./legendColors";

describe("legend registry", () => {
  it("has unique keys and valid light / dark colours", () => {
    expect(new Set(LEGENDS.map((l) => l.key)).size).toBe(LEGENDS.length);
    for (const l of LEGENDS) {
      expect(l.light, l.key).toMatch(/^#[0-9A-F]{6}$/i);
      expect(l.dark, l.key).toMatch(/^#[0-9A-F]{6}$/i);
      expect(LEGEND_GROUPS.some((g) => g.id === l.group), l.key).toBe(true);
    }
  });

  it("default colours are visible and distinct within each group, in light and dark mode", () => {
    expect(visibilityWarnings({})).toEqual([]);
  });

  it("lg() returns the CSS variable", () => {
    expect(lg("actual")).toBe("var(--lg-actual)");
    expect(LEGEND_BY_KEY.actual.label).toBe("Actual (MW)");
  });

  it("colour maths behaves", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21, 0);
    expect(deltaE("#123456", "#123456")).toBe(0);
  });
});

// ── Source scan ────────────────────────────────────────────────────────────────────────────
// Series names that must use the registry: every label, its short form without the unit, and the
// spellings the code uses for the same series.
const ALIASES = [
  "Actual", "Actual (SCADA)", "Actual demand", "UDM", "System Forecast", "Manual Forecast", "Roastering", "Roster",
  "System MAPE", "Manual MAPE", "Temp", "Feels like", "Feels Like", "Humidity %", "Gust", "Dew point", "Cloud",
  "Total supply", "Supply", "East Discom", "West Discom", "Central Discom", "Bid qty",
];
const NAMES = [...new Set([...LEGENDS.map((l) => l.label), ...LEGENDS.map((l) => l.label.replace(/ \(MW\)$| %$/, "")), ...ALIASES])];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NAME_RE_G = new RegExp(`(["'\`])(${NAMES.map(esc).join("|")})\\1`, "g");
/** The series object / tuple / JSX tag around position `at`: back to the bracket that opens it,
 *  forward to the one that closes it (nested brackets such as layers[4] are skipped). */
function seriesAround(line: string, at: number): string {
  const open = "{[(<", close = "}])>";
  let start = 0;
  for (let i = at, d = 0; i >= 0; i--) {
    const c = line[i];
    if (close.includes(c) && !(c === ">" && line[i - 1] === "=")) d++;
    else if (open.includes(c)) { if (d === 0) { start = i; break; } d--; }
  }
  const jsx = line[start] === "<";
  let end = line.length;
  for (let i = start + 1, d = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "=" && line[i + 1] === ">") { i++; continue; } // arrow, not a tag end
    if ("{[(".includes(c) || (!jsx && c === "<")) d++;
    else if ("}])".includes(c) || (!jsx && c === ">")) { if (d === 0) { end = i + 1; break; } d--; }
    else if (jsx && c === ">" && d === 0) { end = i + 1; break; }
  }
  return line.slice(start, end);
}

// Colours a series must not be given directly.
const LITERAL_COLOR = [
  /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/, // hex
  /\bcv\(\s*["']--/,                     // palette token via cv("--…")
  /\b(color|c|pos|neg|fill|stroke):\s*["']--/, // palette token in a spec
  /var\(--ch-/,                          // palette CSS variable
  /\brgba?\(/,                           // rgb()
  /var\(--dc-(s\d|sur|def|surhi|defhi)\)/, // calendar series variables (now legend colours)
];

/** Every hard-coded chart series colour on one source line. Four rules:
 *   1. a series with a legend name (any label in legendColors.ts or an alias) gets a literal colour;
 *   2. a Recharts series element (<Line>, <Bar>, <Area>, <Cell>, <Scatter>, <Pie>) gets one;
 *   3. a Highcharts series object ({ type: "line" | "column" | … }) gets one;
 *   4. a hex palette (four or more hex colours in one array) is declared.
 *  Only the series around each match is checked, so another series on the same line doesn't
 *  count. `// legend-ok: <reason>` marks a line that is deliberately not a legend series. */
const SERIES_TAG = /<(Line|Bar|Area|Cell|Scatter|Pie)\b/g;
const HC_SERIES = /\btype:\s*["'](line|spline|column|bar|area|areaspline|arearange|boxplot|scatter|pie)["']/g;
const HC_COLOR = /\b(color|fillColor|lineColor):\s*["'`](#|rgba?\(|var\(--ch-|--)/;
const HEX_PALETTE = /\[\s*(["']#[0-9a-fA-F]{3,8}["']\s*,\s*){3,}/;
export function scanLine(line: string): string[] {
  if (line.includes("legend-ok")) return [];
  const out: string[] = [];
  const bad = (seg: string) => LITERAL_COLOR.some((re) => re.test(seg));
  for (const m of line.matchAll(NAME_RE_G)) {
    const seg = seriesAround(line, m.index ?? 0);
    if (bad(seg)) out.push(`"${m[2]}"  ${seg.trim().slice(0, 140)}`);
  }
  for (const m of line.matchAll(SERIES_TAG)) {
    const seg = seriesAround(line, (m.index ?? 0) + 1);
    if (bad(seg) && !out.some((o) => o.includes(seg.trim().slice(0, 140)))) out.push(`<${m[1]}>  ${seg.trim().slice(0, 140)}`);
  }
  for (const m of line.matchAll(HC_SERIES)) {
    const seg = seriesAround(line, m.index ?? 0);
    if (HC_COLOR.test(seg) && !out.some((o) => o.includes(seg.trim().slice(0, 140)))) out.push(`${m[1]} series  ${seg.trim().slice(0, 140)}`);
  }
  if (HEX_PALETTE.test(line)) out.push(`hex palette  ${line.trim().slice(0, 140)}`);
  return out;
}

const files = import.meta.glob(["/src/**/*.{ts,tsx}", "!/src/**/*.test.{ts,tsx}", "!/src/theme/**", "!/src/pages/Theme/**"], {
  query: "?raw", import: "default", eager: true,
}) as Record<string, string>;

describe("charts use the shared legend colours", () => {
  it("the scanner flags hard-coded series and passes registry ones", () => {
    expect(scanLine(`<Line dataKey="actual" name="Actual (MW)" stroke="#e11d48" dot={false} />`)).toHaveLength(1);
    expect(scanLine(`<Line stroke={cv("--neg")} name="Actual (MW)" />`)).toHaveLength(1);
    expect(scanLine(`{ type: "column", name: "Buy", color: "#10b981", data: d }`)).toHaveLength(1);
    expect(scanLine(`lines: [{ name: "Forecast", v: D.F, color: "--demand", w: 2 }]`)).toHaveLength(1);
    expect(scanLine(`{ name: "Wind", v: A.layers[4], color: "--c-wind" }`)).toHaveLength(1);
    expect(scanLine(`["Surplus", cv("--pos"), d.gap]`)).toHaveLength(1);
    expect(scanLine(`<Line name="Actual (MW)" stroke={lg("actual")} />`)).toEqual([]);
    expect(scanLine(`[{ name: "Other", color: "--c-state" }, { name: "Wind", color: lg("wind") }]`)).toEqual([]);
    expect(scanLine(`[{ name: "Solar", color: "--c-solar" }]`)).toHaveLength(1);
    expect(scanLine(`<Area dataKey="x" stroke="none" fill={cv("--c-ipp")} />`)).toHaveLength(1);
    expect(scanLine(`<Bar dataKey="x" fill={lg("bidded")} />`)).toEqual([]);
    expect(scanLine(`<ReferenceLine y={0} stroke={cv("--neg")} />`)).toEqual([]);
    expect(scanLine(`{ type: "spline", name: "Foo", color: "#0f766e", data }`)).toHaveLength(1);
    expect(scanLine(`const P = ["#93c5fd", "#475569", "#bef264", "#fdba74"];`)).toHaveLength(1);
    expect(scanLine(`{ name: "Actual", color: "lg:actual" }, { name: "Something else", color: "--demand" }`)).toEqual([]);
    expect(scanLine(`{ name: "Wind", color: "--c-wind" } // legend-ok: generation`)).toEqual([]);
  });

  it("scans the source", () => {
    expect(Object.keys(files).length).toBeGreaterThan(50);
  });

  it("chart specs in src/data use legend keys, never palette tokens", () => {
    const offenders: string[] = [];
    for (const [path, src] of Object.entries(files)) {
      if (!path.startsWith("/src/data/")) continue;
      src.split("\n").forEach((line, i) => {
        if (!line.includes("legend-ok") && /["']--(c-[a-z]+|buy|sell|demand|accent|ink|pos|neg|warn|muted)["']/.test(line)) offenders.push(`${path}:${i + 1}  ${line.trim().slice(0, 140)}`);
      });
    }
    expect(offenders, "Use \"lg:<key>\" for chart colours in specs:\n" + offenders.join("\n")).toEqual([]);
  });

  it("no legend series has a hard-coded colour", () => {
    const offenders: string[] = [];
    for (const [path, src] of Object.entries(files)) {
      src.split("\n").forEach((line, i) => {
        for (const o of scanLine(line)) offenders.push(`${path}:${i + 1}  ${o}`);
      });
    }
    expect(offenders, "Use lg(\"<key>\") from @/theme/legendColors (or \"lg:<key>\" in chart specs) for these series:\n" + offenders.join("\n")).toEqual([]);
  });
});
