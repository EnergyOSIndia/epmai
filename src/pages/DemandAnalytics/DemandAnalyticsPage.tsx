import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { ChartOptions } from "@highcharts/react";
import { AlertTriangle } from "lucide-react";
import { TFS, type TfId } from "@/data/engine";
import { Chart } from "@/components/chart/HChart";
import "@highcharts/react/series/Treemap"; // registers the treemap series type
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AXIS, GRID, highlight, showing, useBoxHeight } from "@/components/overview/weatherHourlyChart";
import { InteractiveLegend, type LegendItem } from "@/components/dayahead/InteractiveLegend";
import { supplyTooltipHtml } from "@/components/weeksupply/SupplyTooltip";
import { SyncDbButton } from "@/components/SyncDbButton";
import { useLongTermDemandAnalytics, useLongTermTotalDemand, useYearAheadDemandAnalytics, type LongTermDemandAnalytics, type LongTermTotalDemand, type TotalDemandBy, type TotalDemandType, type YearAheadDemandAnalytics } from "@/lib/demandAnalytics";
import { YearNavigator } from "@/components/weeksupply/SupplyPeriodPage";
import { istNow } from "@/data/engine";
import { colorOf, lg, lineColor, lineKey, namedKey, type LegendKey } from "@/theme/legendColors";
import { useLegendColors } from "@/theme/LegendColorsProvider";
import { cn } from "@/lib/utils";

/** Demand Analytics (/analytics/demand/<horizon>, from the Home page's Demand name): the demand's
 *  history and patterns per planning horizon. The horizon comes from ?m (Long term by default — the
 *  multi-year view of demand-analytics/Long_Term); Year ahead shows one year (demand-analytics/year-ahead,
 *  this year by default) in the same cards. */
export const DEFAULT_ANALYTICS_TF: TfId = "lt";
export const isTfId = (v: unknown): v is TfId => TFS.some((t) => t.id === v);

/** The page's horizon (?m, else Long term) and a setter that keeps it in the URL. */
export function useAnalyticsTf() {
  const search = useSearch({ strict: false }) as { m?: string };
  const navigate = useNavigate();
  const tf: TfId = isTfId(search.m) ? search.m : DEFAULT_ANALYTICS_TF;
  const setTf = (m: TfId) => navigate({ to: ".", search: (p: Record<string, unknown>) => ({ ...p, m }), replace: true });
  return { tf, setTf };
}

/** The horizon strip under the header: Real-time … Long term, the picked one highlighted. */
export function AnalyticsHorizonStrip() {
  const { tf, setTf } = useAnalyticsTf();
  return (
    // Same look as the Planning-horizon page's Module strip: one card holding the tabs.
    <div className="flex items-center gap-3">
      <div role="radiogroup" aria-label="Planning horizon" className="scroll-x -mx-1 flex-1 px-1 pb-2">
      <div className="grid gap-1 overflow-visible rounded-xl border bg-card p-1 shadow-sm" style={{ gridTemplateColumns: `repeat(${TFS.length}, minmax(0,1fr))`, minWidth: TFS.length * 92 }}>
        {TFS.map((t) => {
          const on = t.id === tf;
          return (
            <button key={t.id} type="button" role="radio" aria-checked={on} data-on={on} onClick={() => setTf(t.id)}
              className={cn("ruler-seg rounded-lg px-3 py-1.5 text-left transition-colors hover:bg-accent")}>
              <span className="block truncate text-[13px] font-semibold leading-tight">{t.name}</span>
              <span className={cn("block truncate text-[11px] leading-tight", on ? "opacity-85" : "text-muted-foreground")}>{t.span}</span>
            </button>
          );
        })}
      </div>
      </div>
    </div>
  );
}

export function DemandAnalyticsPage() {
  const { tf } = useAnalyticsTf();
  const year = useLongTermDemandAnalytics(tf === "lt");
  const name = TFS.find((t) => t.id === tf)!.name;

  if (tf === "yr") return <YearAheadView />;
  if (tf !== "lt") {
    return (
      <div className={cn(CARD, FULL, "items-center p-8 text-[12px] text-muted-foreground")}>
        <span>Demand analytics for <span className="font-semibold text-foreground">{name}</span> is not available yet.</span>
      </div>
    );
  }
  const d = year.data;
  return (
    <div className={cn("flex flex-col gap-2", FULL)}>
      {year.error && (
        <p className="flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-[12px] text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5" />Live data unreachable ({year.error})
        </p>
      )}
      {!d ? (year.loading ? <div className="h-72 animate-pulse rounded-xl bg-muted" /> : null) : <LongTermAnalytics d={d} onSync={year.sync} />}
    </div>
  );
}

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${MON3[m - 1]} ${y}`; };
const mw = (v: number | null | undefined) => (v == null ? "—" : Math.round(v).toLocaleString("en-IN"));
// Same card / table look as the Overview page.
// The page's 8 px edge comes from the app shell (same on every page).
const FULL = "";
const CARD = "flex h-full min-h-0 min-w-0 flex-col rounded-xl border bg-card p-3";
const TH = "px-2 py-1.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground";
const ZEBRA = "bg-muted/50";
const TDS = "px-2 py-[3px] text-[12px]"; // a slightly tighter row, so 12 months fit the half card

/** A chart card like the Overview's: bold title with a short note, the chart filling the card, and
 *  the legend underneath — click a key to hide / show its series, hover it to highlight. */
function ChartCard({ title, note, legend, action, children }: {
  title: string; note?: string; legend: LegendItem[]; action?: ReactNode;
  children: (h: number, hidden: Set<string>, onChart: (c: any) => void) => ReactNode;
}) {
  const [ref, h] = useBoxHeight<HTMLDivElement>();
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const toggle = (k: string) => setHidden((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const chartRef = useRef<any>(null);
  const onChart = useCallback((c: any) => { chartRef.current = c; }, []);
  return (
    <div className={CARD}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] font-bold">{title}{note && <span className="ml-2 text-[11px] font-normal text-muted-foreground">{note}</span>}</div>
        {action}
      </div>
      <div ref={ref} className="min-h-0 flex-1">{h > 0 && children(h, hidden, onChart)}</div>
      <div className="mt-1"><InteractiveLegend items={legend} hidden={hidden} onToggle={toggle} variant="line" onHover={(k) => highlight(chartRef.current, k)} /></div>
    </div>
  );
}

/** Shared Highcharts options, as on the Overview: no built-in legend (the card's is used), dashed MW
 *  grid, crosshair, and the white tooltip with one "● name: value" row per shown series. */
function baseOptions(height: number, categories: string[], header: (i: number) => string, onChart: (c: any) => void, labelStep?: number): ChartOptions {
  return {
    chart: {
      animation: false, height, spacing: [6, 4, 4, 2], backgroundColor: "transparent", style: { fontFamily: "inherit" },
      events: { render(this: any) { onChart(this); } },
    },
    title: { text: undefined }, credits: { enabled: false }, accessibility: { enabled: false },
    legend: { enabled: false },
    xAxis: {
      categories, tickLength: 0, crosshair: { color: GRID },
      labels: { style: { ...AXIS, fontSize: "9.5px" }, autoRotation: [0], rotation: 0, ...(labelStep ? { step: labelStep } : {}) },
    },
    yAxis: { title: { text: "MW", style: AXIS }, gridLineDashStyle: "Dash", gridLineColor: GRID, labels: { style: AXIS } },
    tooltip: {
      shared: true, useHTML: true, outside: true, hideDelay: 0, animation: false, backgroundColor: "#ffffff", borderColor: GRID, borderRadius: 6, padding: 8,
      formatter(this: any) {
        return supplyTooltipHtml(header(this.points[0].point.index),
          this.points.filter((p: any) => p.y != null).map((p: any) => ({ name: p.series.name, color: p.color, value: p.y })));
      },
    },
    plotOptions: {
      series: { animation: false, marker: { enabled: false }, states: { inactive: { enabled: false } } },
      // Lines and areas run edge to edge (first point on the left edge, last on the right) instead of
      // starting half a slot in; bars keep their slots.
      line: { pointPlacement: "on" }, spline: { pointPlacement: "on" }, area: { pointPlacement: "on" }, areaspline: { pointPlacement: "on" },
      column: { borderWidth: 0, groupPadding: 0.12, pointPadding: 0.04 },
    },
  };
}

/** A "nice" step for an axis: 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 × a power of ten. */
const niceStep = (x: number) => { const p = 10 ** Math.floor(Math.log10(x)), m = x / p; return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8].find((s) => m <= s + 1e-9) ?? 10) * p; };

/** Auto-scaled MW axis for the shown series (hidden ones left out): it hugs the data instead of
 *  starting at 0, with 4–6 round steps — whichever wastes the least space. */
function autoAxis(series: { visible?: boolean; data: (number | null)[] }[]) {
  const vals = series.filter((s) => s.visible !== false).flatMap((s) => s.data).filter((v): v is number => v != null);
  if (!vals.length) return {};
  const lo = Math.min(...vals), hi = Math.max(...vals);
  let best: { min: number; step: number; n: number; waste: number } | null = null;
  for (let n = 4; n <= 6; n++) {
    let step = niceStep(Math.max((hi - lo) / n, 1)), min = Math.floor(lo / step) * step;
    for (let k = 0; k < 12 && min + n * step < hi; k++) { step = niceStep(step * 1.01); min = Math.floor(lo / step) * step; }
    const waste = n * step - (hi - lo);
    if (!best || waste < best.waste) best = { min, step, n, waste };
  }
  const { min, step, n } = best!;
  return { min, max: min + n * step, tickPositions: Array.from({ length: n + 1 }, (_, k) => min + k * step), startOnTick: false, endOnTick: false };
}

/** The chart's options with its series (legend-hidden ones switched off) and the auto-scaled axis. */
function withSeries(base: ChartOptions, series: any[], hidden: Set<string>): ChartOptions {
  const shown = showing<any>(series, hidden);
  return { ...base, yAxis: { ...(base.yAxis as object), ...autoAxis(shown) }, series: shown };
}

/** Season bars' own light colour set, in order: Soft Blue, Mint Green, Peach Orange, Lavender
 *  Purple, Dusty Rose, Soft Teal (legendColors · seasonYears); a seventh year starts the list again. */
const SEASON_KEYS: LegendKey[] = ["seasonYear1", "seasonYear2", "seasonYear3", "seasonYear4", "seasonYear5", "seasonYear6"];
/** Year i (0 = oldest) → its season colour. */
const seasonColor = (i: number, _n?: number) => lg(SEASON_KEYS[i % SEASON_KEYS.length]);
/** A colour made darker by mixing in black (`k` = how much): the bars' outline, so the light fills
 *  keep a crisp edge on the white card. Worked out from the shared colour, never a fixed value. */
const darker = (c: string, k: number) => {
  const m = c.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return c;
  const [r, g, b] = m.slice(1).map((x) => Math.round(parseInt(x, 16) * (1 - k)));
  return `rgb(${r}, ${g}, ${b})`;
};

/** Month-on-Month Growth chart — API values only: each month's change_percent as a bar from a 0
 *  line, Surplus (green, above 0) or Deficit (red, below 0) by the API's own status. */
function growthOptions(g: LongTermDemandAnalytics["growth"][number], h: number, hidden: Set<string>, onChart: (c: any) => void): ChartOptions {
  const cats = g.months.map((m) => m.month);
  const base = baseOptions(h, cats, (i) => `${cats[i]} · ${g.from} → ${g.to}`, onChart);
  const series = showing<any>([
    { type: "column", name: "Surplus", color: lg("surplus"), borderRadius: 3, data: g.months.map((m) => (m.status === "surplus" && m.pct !== 0 ? m.pct : null)) },
    { type: "column", name: "Deficit", color: lg("deficit"), borderRadius: 3, data: g.months.map((m) => (m.status === "deficit" && m.pct !== 0 ? m.pct : null)) },
    // A month the API gives 0.00 % for: a small grey bar on the 0 line (minPointLength), so it can be
    // hovered and its tooltip reads "No change: 0.00".
    { type: "column", name: "No change", color: lg("otherItems"), borderRadius: 2, minPointLength: 5, data: g.months.map((m) => (m.pct === 0 ? 0 : null)) },
  ], hidden);
  // The change % axis, auto-scaled to the shown bars like the other charts — always with the 0 line.
  const axis = autoAxis([...series, { data: [0] }]);
  return {
    ...base,
    yAxis: {
      ...(base.yAxis as object), title: { text: "Change %", style: AXIS }, labels: { style: AXIS, format: "{value}%" },
      ...axis,
      plotLines: [{ value: 0, color: "#94a3b8", width: 1, zIndex: 2 }],
    },
    // One bar per month (a month is either Surplus or Deficit), centred on its month.
    plotOptions: { ...base.plotOptions, column: { ...(base.plotOptions as any).column, grouping: false, pointPadding: 0.15, groupPadding: 0.1 } },
    series,
  };
}

function LongTermAnalytics({ d, onSync }: { d: LongTermDemandAnalytics; onSync: () => Promise<boolean> }) {
  const { isDark, overrides } = useLegendColors();
  const years = d.years.map(String);
  const last = d.peaks[d.peaks.length - 1];
  const [growthIdx, setGrowthIdx] = useGrowthPick(d.growth.length);
  const g = d.growth[growthIdx];
  const growthLegend: LegendItem[] = [
    { key: "Surplus", label: "Surplus", color: lg("surplus"), mark: "bar" },
    { key: "Deficit", label: "Deficit", color: lg("deficit"), mark: "bar" },
    { key: "No change", label: "No change", color: lg("otherItems"), mark: "bar" },
  ];
  // One colour per year, the same in every chart.
  const yearLegend: LegendItem[] = years.map((y, i) => ({ key: y, label: y, color: lineColor(y, i), mark: "line" }));
  const yearBars: LegendItem[] = years.map((y, i) => ({ key: y, label: y, color: seasonColor(i, years.length), mark: "bar" }));
  const peakLegend: LegendItem[] = [
    { key: "Peak", label: "Peak", color: lg("actual"), mark: "bar" },
    { key: "Lowest", label: "Lowest", color: lg("systemForecast"), mark: "bar" },
  ];
  const seasonNames = d.seasons[0] ? Object.keys(d.seasons[0].bySeason) : [];
  // Year lines: smooth, the latest year bold in front (with a light fill on the load curve), last year
  // a bit lighter, older years thin and faded behind — the eye goes to this year against the past.
  const yearLine = (y: string, i: number, data: (number | null)[], fill = false) => {
    const age = years.length - 1 - i; // 0 = latest
    const color = lineColor(y, i);
    return {
      type: fill && age === 0 ? "areaspline" : "spline", name: y, color, data,
      lineWidth: age === 0 ? 3 : age === 1 ? 2 : 1.5,
      opacity: age === 0 ? 1 : age === 1 ? 0.85 : 0.55,
      zIndex: years.length - age,
      ...(fill && age === 0 ? { fillOpacity: 0.1, threshold: null } : {}),
      marker: { enabled: !fill && age === 0, radius: 3.5, symbol: "circle", lineWidth: 1.5, lineColor: "#ffffff" },
      states: { hover: { lineWidthPlus: 1 } },
    };
  };
  // Wider bars (less space between bars and between seasons), each with a 1 px outline in a darker
  // shade of its own colour.
  const yearBar = (y: string, i: number, data: (number | null)[]) => ({
    type: "column", name: y, color: seasonColor(i, years.length), data, borderRadius: 3, pointPadding: 0.02, groupPadding: 0.07,
    borderWidth: 1, borderColor: darker(colorOf(SEASON_KEYS[i % SEASON_KEYS.length], isDark, overrides), 0.28),
  });
  const curveCats = d.loadCurve.map((b) => b.time.slice(0, 5));
  // Total demand treemap: month / season and sum / average picks; Sync re-checks both APIs.
  const [totalBy, setTotalBy] = useState<TotalDemandBy>("month");
  const [totalType, setTotalType] = useState<TotalDemandType>("average");
  const [totalYear, setTotalYear] = useState("ALL");
  const total = useLongTermTotalDemand(totalBy, totalType, totalYear);
  // Year choices from the API's years: All, then the latest year first.
  const yearOpts = [{ id: "ALL", label: "All years" }, ...[...years].reverse().map((y) => ({ id: y, label: y }))];
  const syncAll = async () => { const a = await onSync(); const b = await total.sync(); return a || b; };

  return (
    <>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Kpi label={`Peak ${last?.year ?? ""}`} value={mw(last?.peak)} unit="MW" />
        <Kpi label={`Lowest ${last?.year ?? ""}`} value={mw(last?.lowest)} unit="MW" />
        <Kpi label="Years of data" value={`${years[0]} – ${years[years.length - 1]}`} />
        <Kpi label="Data till" value={fmtDate(d.dataTill)} action={<SyncDbButton onSync={syncAll} />} />
      </div>

      <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[340px]">
        <ChartCard title="Peak and Lowest Demand" note="highest and lowest block of each year" legend={peakLegend}>
          {(h, hidden, onChart) => <Chart options={withSeries(baseOptions(h, years, (i) => years[i], onChart), [
            { type: "column", name: "Peak", color: lg("actual"), borderRadius: 3, data: d.peaks.map((p) => p.peak) },
            { type: "column", name: "Lowest", color: lg("systemForecast"), borderRadius: 3, data: d.peaks.map((p) => p.lowest) },
          ], hidden)} />}
        </ChartCard>
        <ChartCard title="Monthly Average Demand" note="each year's average per month" legend={yearLegend}>
          {(h, hidden, onChart) => <Chart options={withSeries(baseOptions(h, MON3, (i) => d.monthly[i]?.month ?? MON3[i], onChart),
            years.map((y, i) => yearLine(y, i, d.monthly.map((m) => m.byYear[y] ?? null))), hidden)} />}
        </ChartCard>
      </div>

      <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[340px]">
        <ChartCard title="Load Curve" note="each year's average per 15-min block" legend={yearLegend}>
          {(h, hidden, onChart) => <Chart options={withSeries(baseOptions(h, curveCats, (i) => `Block ${i + 1} (${d.loadCurve[i]?.time ?? ""})`, onChart, 8),
            years.map((y, i) => yearLine(y, i, d.loadCurve.map((b) => b.byYear[y] ?? null), true)), hidden)} />}
        </ChartCard>
        <ChartCard title="Season Average Demand" note="each season's average per year" legend={yearBars}>
          {(h, hidden, onChart) => <Chart options={withSeries(baseOptions(h, seasonNames, (i) => seasonNames[i], onChart),
            d.seasons.map((s, i) => yearBar(String(s.year), i, seasonNames.map((n) => s.bySeason[n] ?? null))), hidden)} />}
        </ChartCard>
      </div>

      <div className="h-[calc(100vh-250px)] min-h-[480px]">
        <TotalDemandCard data={total.data} error={total.error} by={totalBy} type={totalType} onBy={setTotalBy} onType={setTotalType}
          year={totalYear} yearOpts={yearOpts} onYear={setTotalYear} />
      </div>

      {g && (
        <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[minmax(340px,auto)]">
          <ChartCard title="Month-on-Month Growth" note="against the previous year" legend={growthLegend}
            action={
              <div className="flex flex-wrap gap-1">
                {d.growth.map((x, i) => (
                  <button key={x.period} type="button" onClick={() => setGrowthIdx(i)}
                    className={cn("h-6 rounded-md border px-1.5 text-[10.5px] font-semibold", i === growthIdx ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}>
                    {x.from}→{x.to.slice(2)}
                  </button>
                ))}
              </div>
            }>
            {(h, hidden, onChart) => <Chart options={growthOptions(g, h, hidden, onChart)} />}
          </ChartCard>
          <div className={CARD}>
            <div className="mb-1 text-[13px] font-bold">Month-on-Month Growth · {g.from} → {g.to}<span className="ml-2 text-[11px] font-normal text-muted-foreground">values</span></div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b">
                    <th className={cn(TH, "py-1")}>Month</th>
                    <th className={cn(TH, "py-1 text-right")}>{g.from} (MW)</th>
                    <th className={cn(TH, "py-1 text-right")}>{g.to} (MW)</th>
                    <th className={cn(TH, "py-1 text-right")}>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {g.months.map((m, i) => {
                    const tone = (v: number | null) => (v == null ? "" : v >= 0 ? "text-emerald-600" : "text-rose-600");
                    return (
                      <tr key={m.month} className={i % 2 === 0 ? ZEBRA : undefined}>
                        <td className={cn(TDS, "font-medium")}>{m.month}</td>
                        <td className={cn(TDS, "text-right tabular-nums")}>{mw(m.a)}</td>
                        <td className={cn(TDS, "text-right tabular-nums")}>{mw(m.b)}</td>
                        <td className={cn(TDS, "text-right font-semibold tabular-nums", tone(m.pct))}>{m.pct == null ? "—" : `${m.pct >= 0 ? "+" : ""}${m.pct.toFixed(2)}%`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const BY_OPTS: { id: TotalDemandBy; label: string }[] = [{ id: "month", label: "Month" }, { id: "season", label: "Season" }];
const TYPE_OPTS: { id: TotalDemandType; label: string }[] = [{ id: "sum", label: "Sum" }, { id: "average", label: "Average" }];

function Pick<T extends string>({ label, value, opts, onChange }: { label: string; value: T; opts: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger aria-label={label} className="h-7 w-auto min-w-[104px] gap-1.5 text-[12px]"><SelectValue /></SelectTrigger>
      <SelectContent>{opts.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** Total demand treemap (long-term/total-demand, every year): one column per year (2021 → this year,
 *  its name on top, one colour per year as on the year lines), split into one tile per month or season
 *  sized by the API's sum or average. */
function TotalDemandCard({ data, error, by, type, onBy, onType, year, yearOpts, onYear }: {
  data: LongTermTotalDemand | null; error: string | null; by: TotalDemandBy; type: TotalDemandType;
  onBy: (v: TotalDemandBy) => void; onType: (v: TotalDemandType) => void;
  year: string; yearOpts: { id: string; label: string }[]; onYear: (v: string) => void;
}) {
  const { isDark, overrides } = useLegendColors();
  const [ref, h] = useBoxHeight<HTMLDivElement>();
  const measure = type === "sum" ? "Sum" : "Average";
  const points: any[] = [];
  const allYears = yearOpts.slice(1).map((o) => o.id).reverse(); // oldest first, for each year's colour
  (data?.years ?? []).forEach((y) => {
    const year = String(y);
    const i = Math.max(0, allYears.indexOf(year)); // the year keeps its colour when picked alone
    // The soft year colours of the Season Average bars (Soft Blue, Mint Green, Peach Orange…).
    const color = colorOf(SEASON_KEYS[i % SEASON_KEYS.length], isDark, overrides);
    points.push({ id: `y${year}`, name: year, color, sortIndex: i }); // years left → right
    (data?.groups ?? []).forEach((g, j) => {
      const v = g.byYear[year];
      // Months / seasons in the API's order (Jan → Dec / Winter → Late Winter) inside each year.
      if (v != null && v > 0) points.push({ id: `y${year}-${j}`, parent: `y${year}`, name: g.name, value: v, sortIndex: j, custom: { year } });
    });
  });
  const label = { textOutline: "none", color: "#1f2937" }; // dark text on the light tiles
  const HEAD = 18; // room above the plot for the year names
  const options: ChartOptions = {
    chart: {
      animation: false, height: h, spacing: [HEAD, 0, 0, 0], backgroundColor: "transparent", style: { fontFamily: "inherit" },
      events: {
        // Each year's name, drawn by Highcharts centred above its column (redrawn on every render).
        render(this: any) {
          this.yearHeads?.destroy();
          const g = this.renderer.g("year-heads").add();
          for (const pt of this.series[0]?.points ?? []) {
            if (pt.parent || !pt.shapeArgs) continue;
            this.renderer.text(pt.name, this.plotLeft + pt.shapeArgs.x + pt.shapeArgs.width / 2, this.plotTop - 5)
              .attr({ align: "center" })
              .css({ color: darker(pt.color, 0.35), fontSize: "11px", fontWeight: "700", letterSpacing: "0.04em" })
              .add(g);
          }
          this.yearHeads = g;
        },
      },
    },
    title: { text: undefined }, credits: { enabled: false }, accessibility: { enabled: false }, legend: { enabled: false },
    tooltip: {
      useHTML: true, outside: true, hideDelay: 0, animation: false, backgroundColor: "#ffffff", borderColor: GRID, borderRadius: 6, padding: 8,
      // Bigger text than the other charts' tooltip, and the value with thousands commas (13,528).
      formatter(this: any) {
        const p = this.point;
        const head = p.parent ? `${p.name} ${p.custom?.year ?? ""}` : p.name;
        return `<div style="font-size:13px;line-height:1.5;color:#0f172a">`
          + `<div style="font-size:14px;font-weight:700;margin-bottom:3px">${head}</div>`
          + `<div style="white-space:nowrap"><span style="color:${p.color};font-size:15px;line-height:1">●</span> ${measure}: <b>${mw(p.value)}</b></div></div>`;
      },
    },
    series: [{
      // Months / seasons side by side as columns (in order), each column's years packed inside.
      type: "treemap", layoutAlgorithm: "stripes", layoutStartingDirection: "vertical", alternateStartingDirection: false, allowTraversingTree: false, animation: false, data: points,
      borderColor: "#ffffff", borderWidth: 3,
      states: { hover: { brightness: 0.08 } },
      levels: [
        { level: 1, layoutAlgorithm: "stripes", layoutStartingDirection: "vertical", borderWidth: 0, dataLabels: { enabled: false } },
        { level: 2, layoutAlgorithm: "strip", layoutStartingDirection: "horizontal", borderWidth: 3, borderColor: "#ffffff",
          dataLabels: { enabled: true, useHTML: false, style: { ...label, fontSize: "11px", fontWeight: "600" },
            // The year and the API's value under it.
            formatter(this: any) { return `${this.point.name}<br/><span style="font-weight:400;font-size:10px">${mw(this.point.value)}</span>`; } } },
      ],
    } as any],
  };
  return (
    <div className={CARD}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] font-bold">Total Demand<span className="ml-2 text-[11px] font-normal text-muted-foreground">{measure.toLowerCase()} of actual demand per {by}, {year === "ALL" ? "each year" : year}</span></div>
        <div className="flex items-center gap-1.5">
          <Pick label="Year" value={year} opts={yearOpts} onChange={onYear} />
          <Pick label="Group by" value={by} opts={BY_OPTS} onChange={onBy} />
          <Pick label="Measure" value={type} opts={TYPE_OPTS} onChange={onType} />
        </div>
      </div>
      <div ref={ref} className="min-h-0 flex-1">
        {error ? <div className="grid h-full place-items-center text-[12px] text-muted-foreground">{error}</div>
          : !data ? <div className="grid h-full place-items-center text-[12px] text-muted-foreground">Loading…</div>
          : h > 0 && <Chart options={options} />}
      </div>
    </div>
  );
}

/** The picked year pair of the growth table: the latest by default. */
function useGrowthPick(n: number): [number, (i: number) => void] {
  const [i, setI] = useState(Math.max(0, n - 1));
  useEffect(() => { setI(Math.max(0, n - 1)); }, [n]);
  return [Math.min(i, Math.max(0, n - 1)), setI];
}

/** A number tile like the Overview weather card's stats: small uppercase label, bold value. */
function Kpi({ label, value, unit, note, action }: { label: string; value: string; unit?: string; note?: string; action?: ReactNode }) {
  return (
    <div className="relative rounded-xl border bg-card px-3 py-2">
      {action && <div className="absolute right-2 top-2">{action}</div>}
      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5 flex items-baseline gap-1">
        <span className="text-[20px] font-bold tabular-nums leading-tight">{value}</span>
        {unit && <span className="text-[11px] font-medium text-muted-foreground">{unit}</span>}
      </div>
      {note && <div className="text-[11px] text-muted-foreground">{note}</div>}
    </div>
  );
}

/* ── Year ahead: one year, month by month (demand-analytics/year-ahead) ─────────────────────────── */

/** Year ahead, built like Long term: the same tiles, chart cards, legends and growth chart, for one
 *  year (this year by default; the navigator goes back to the first year with data). API values only. */
function YearAheadView() {
  const thisYear = istNow().getFullYear();
  const [year, setYear] = useState(thisYear);
  const q = useYearAheadDemandAnalytics(true, year);
  const nav = <YearNavigator year={year} canNext={year < thisYear} onShift={(dir) => setYear((y) => Math.min(thisYear, y + dir))} />;
  return (
    <div className={cn("flex flex-col gap-2", FULL)}>
      {q.error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2">
          <p className="flex items-center gap-2 text-[12px] text-amber-800"><AlertTriangle className="h-3.5 w-3.5" />{q.error}</p>
          {nav}
        </div>
      )}
      {!q.data ? (q.loading ? <div className="h-72 animate-pulse rounded-xl bg-muted" /> : null) : <YearAheadAnalytics d={q.data} nav={nav} onSync={q.sync} />}
    </div>
  );
}

/** The months' colours, one per month (the line palette's 12 slots), used on the Load Curve. */
const monthKey = (m: string, i: number): LegendKey => namedKey(m) ?? lineKey(i);
const monthColor = (m: string, i: number) => lg(monthKey(m, i));

function YearAheadAnalytics({ d, nav, onSync }: { d: YearAheadDemandAnalytics; nav: ReactNode; onSync: () => Promise<boolean> }) {
  const { isDark, overrides } = useLegendColors();
  const months = d.monthly.map((m) => m.month);
  const short = (m: string) => m.slice(0, 3);
  const peakLegend: LegendItem[] = [
    { key: "Peak", label: "Peak", color: lg("actual"), mark: "bar" },
    { key: "Lowest", label: "Lowest", color: lg("systemForecast"), mark: "bar" },
  ];
  const avgLegend: LegendItem[] = [{ key: String(d.year), label: String(d.year), color: lineColor(String(d.year), 0), mark: "line" }];
  const monthLegend: LegendItem[] = months.map((m, i) => ({ key: m, label: short(m), color: monthColor(m, i), mark: "line" }));
  const seasonLegend: LegendItem[] = [{ key: "Season average", label: "Season average", color: lg("seasonYear1"), mark: "bar" }];
  const growthLegend: LegendItem[] = [
    { key: "Surplus", label: "Surplus", color: lg("surplus"), mark: "bar" },
    { key: "Deficit", label: "Deficit", color: lg("deficit"), mark: "bar" },
    { key: "No change", label: "No change", color: lg("otherItems"), mark: "bar" },
  ];
  const curveCats = d.loadCurve.map((b) => b.time.slice(0, 5));
  const growthCats = d.growth.map((g) => `${g.from}→${g.to}`);
  const tone = (v: number | null) => (v == null ? "" : v >= 0 ? "text-emerald-600" : "text-rose-600");

  return (
    <>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="relative rounded-xl border bg-card px-3 py-2">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Year</div>
          <div className="mt-1">{nav}</div>
        </div>
        <Kpi label="State" value={d.state} />
        <Kpi label="Months" value={months.length ? `${short(months[0])} – ${short(months[months.length - 1])}` : "—"} />
        <Kpi label="Today" value={fmtDate(d.today)} action={<SyncDbButton onSync={onSync} />} />
      </div>

      <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[340px]">
        <ChartCard title="Peak and Lowest Demand" note={`highest and lowest block of each month · ${d.year}`} legend={peakLegend}>
          {(h, hidden, onChart) => <Chart options={withSeries(baseOptions(h, d.peaks.map((p) => short(p.month)), (i) => `${d.peaks[i]?.month ?? ""} ${d.year}`, onChart), [
            { type: "column", name: "Peak", color: lg("actual"), borderRadius: 3, data: d.peaks.map((p) => p.peak) },
            { type: "column", name: "Lowest", color: lg("systemForecast"), borderRadius: 3, data: d.peaks.map((p) => p.lowest) },
          ], hidden)} />}
        </ChartCard>
        <ChartCard title="Monthly Average Demand" note={`each month's average · ${d.year}`} legend={avgLegend}>
          {(h, hidden, onChart) => <Chart options={withSeries(baseOptions(h, months.map(short), (i) => `${months[i]} ${d.year}`, onChart), [
            {
              type: "areaspline", name: String(d.year), color: lineColor(String(d.year), 0), lineWidth: 3, fillOpacity: 0.1, threshold: null,
              marker: { enabled: true, radius: 3.5, symbol: "circle", lineWidth: 1.5, lineColor: "#ffffff" }, data: d.monthly.map((m) => m.demand),
            },
          ], hidden)} />}
        </ChartCard>
      </div>

      <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[340px]">
        <ChartCard title="Load Curve" note={`each month's average per 15-min block · ${d.year}`} legend={monthLegend}>
          {(h, hidden, onChart) => {
            // Like Long term's Load Curve: smooth lines, the latest month with data bold in front with a
            // light fill, the month before a bit lighter, older months thin and faded behind.
            const base = baseOptions(h, curveCats, (i) => `Block ${i + 1} (${d.loadCurve[i]?.time ?? ""})`, onChart, 8);
            const has = (m: string) => d.loadCurve.some((b) => b.byMonth[m] != null);
            const withData = months.filter(has);
            const series = showing<any>(months.map((m, i) => {
              const age = withData.length - 1 - withData.indexOf(m); // 0 = latest month with data
              const latest = age === 0;
              return {
                type: latest ? "areaspline" : "spline", name: m, color: monthColor(m, i), data: d.loadCurve.map((b) => b.byMonth[m] ?? null),
                lineWidth: latest ? 3 : age === 1 ? 2 : 1.5,
                opacity: latest ? 1 : age === 1 ? 0.85 : 0.55,
                zIndex: months.length - age,
                ...(latest ? { fillOpacity: 0.1, threshold: null } : {}),
                marker: { enabled: false },
                states: { hover: { lineWidthPlus: 1 } },
              };
            }), hidden);
            return <Chart options={{ ...base, yAxis: { ...(base.yAxis as object), ...autoAxis(series) }, series }} />;
          }}
        </ChartCard>
        <ChartCard title="Season Average Demand" note={`each season's average · ${d.year}`} legend={seasonLegend}>
          {(h, hidden, onChart) => <Chart options={withSeries(baseOptions(h, d.seasons.map((s) => s.name), (i) => `${d.seasons[i]?.name ?? ""} (${(d.seasons[i]?.months ?? []).map(short).join(", ")})`, onChart), [
            {
              type: "column", name: "Season average", color: lg("seasonYear1"), borderRadius: 3, borderWidth: 1,
              borderColor: darker(colorOf("seasonYear1", isDark, overrides), 0.28), pointPadding: 0.08, groupPadding: 0.08, data: d.seasons.map((s) => s.demand),
            },
          ], hidden)} />}
        </ChartCard>
      </div>

      {d.growth.length > 0 && (
        <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[minmax(340px,auto)]">
          <ChartCard title="Month-on-Month Growth" note={`against the previous month · ${d.year}`} legend={growthLegend}>
            {(h, hidden, onChart) => {
              const base = baseOptions(h, growthCats, (i) => `${d.growth[i]?.from ?? ""} → ${d.growth[i]?.to ?? ""} ${d.year}`, onChart);
              const series = showing<any>([
                { type: "column", name: "Surplus", color: lg("surplus"), borderRadius: 3, data: d.growth.map((g) => (g.status === "surplus" && g.pct !== 0 ? g.pct : null)) },
                { type: "column", name: "Deficit", color: lg("deficit"), borderRadius: 3, data: d.growth.map((g) => (g.status === "deficit" && g.pct !== 0 ? g.pct : null)) },
                { type: "column", name: "No change", color: lg("otherItems"), borderRadius: 2, minPointLength: 5, data: d.growth.map((g) => (g.pct === 0 ? 0 : null)) },
              ], hidden);
              return <Chart options={{
                ...base,
                yAxis: { ...(base.yAxis as object), title: { text: "Change %", style: AXIS }, labels: { style: AXIS, format: "{value}%" }, ...autoAxis([...series, { data: [0] }]), plotLines: [{ value: 0, color: "#94a3b8", width: 1, zIndex: 2 }] },
                plotOptions: { ...base.plotOptions, column: { ...(base.plotOptions as any).column, grouping: false, pointPadding: 0.15, groupPadding: 0.1 } },
                series,
              }} />;
            }}
          </ChartCard>
          <div className={CARD}>
            <div className="mb-1 text-[13px] font-bold">Month-on-Month Growth · {d.year}<span className="ml-2 text-[11px] font-normal text-muted-foreground">values</span></div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b">
                    <th className={cn(TH, "py-1")}>Months</th>
                    <th className={cn(TH, "py-1 text-right")}>From (MW)</th>
                    <th className={cn(TH, "py-1 text-right")}>To (MW)</th>
                    <th className={cn(TH, "py-1 text-right")}>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {d.growth.map((g, i) => (
                    <tr key={g.period} className={i % 2 === 0 ? ZEBRA : undefined}>
                      <td className={cn(TDS, "font-medium")}>{g.from} → {g.to}</td>
                      <td className={cn(TDS, "text-right tabular-nums")}>{mw(g.a)}</td>
                      <td className={cn(TDS, "text-right tabular-nums")}>{mw(g.b)}</td>
                      <td className={cn(TDS, "text-right font-semibold tabular-nums", tone(g.pct))}>{g.pct == null ? "—" : `${g.pct >= 0 ? "+" : ""}${g.pct.toFixed(2)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
