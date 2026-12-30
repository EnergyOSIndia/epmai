import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { ChartOptions } from "@highcharts/react";
import { AlertTriangle, ChevronLeft, ChevronRight } from "lucide-react";
import { TFS, type TfId } from "@/data/engine";
import { Chart } from "@/components/chart/HChart";
import "@highcharts/react/series/Treemap"; // registers the treemap series type
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AXIS, GRID, highlight, showing, useBoxHeight } from "@/components/overview/weatherHourlyChart";
import { InteractiveLegend, type LegendItem } from "@/components/dayahead/InteractiveLegend";
import { supplyTooltipHtml } from "@/components/weeksupply/SupplyTooltip";
import { SyncDbButton } from "@/components/SyncDbButton";
import { useLongTermDemandAnalytics, useLongTermTotalDemand, useMonthAheadDemandAnalytics, useYearAheadDemandAnalytics, type LongTermDemandAnalytics, type MonthAheadDemandAnalytics, type MonthGrowth, type LongTermTotalDemand, type TotalDemandBy, type TotalDemandType, type YearAheadDemandAnalytics } from "@/lib/demandAnalytics";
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
  if (tf === "mo") return <MonthAheadView />;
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
        <Kpi label="Data till" value={fmtDate(d.dataTill)} action={<SyncDbButton compact onSync={syncAll} />} />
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
  const FOOT = 22; // room under the plot for the year names (the x axis)
  const single = year !== "ALL";
  const options: ChartOptions = {
    chart: {
      animation: false, height: h, spacing: [0, 0, FOOT, 0], backgroundColor: "transparent", style: { fontFamily: "inherit" },
      events: {
        // Each year's name, drawn by Highcharts centred under its column like an x axis (redrawn on
        // every render). Click a year to show that year alone; with one year shown, "‹ All years"
        // (or the year again) goes back to every year.
        render(this: any) {
          const chart = this;
          chart.yearHeads?.destroy();
          const g = chart.renderer.g("year-heads").add();
          const y = chart.plotTop + chart.plotHeight + 15;
          const link = (el: any, color: string, go: () => void) => el
            .css({ color, cursor: "pointer" })
            .on("mouseover", () => el.css({ textDecoration: "underline" }))
            .on("mouseout", () => el.css({ textDecoration: "none" }))
            .on("click", go)
            .add(g);
          for (const pt of chart.series[0]?.points ?? []) {
            if (pt.parent || !pt.shapeArgs) continue;
            const el = chart.renderer.text(pt.name, chart.plotLeft + pt.shapeArgs.x + pt.shapeArgs.width / 2, y)
              .attr({ align: "center", title: single ? "Show all years" : `Show ${pt.name} only` })
              .css({ fontSize: "12px", fontWeight: "700", letterSpacing: "0.04em" });
            link(el, darker(pt.color, 0.35), () => onYear(single ? "ALL" : pt.name));
          }
          if (single) {
            const back = chart.renderer.text("‹ All years", chart.plotLeft + 4, y).css({ fontSize: "12px", fontWeight: "600" });
            link(back, "#475569", () => onYear("ALL"));
          }
          chart.yearHeads = g;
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
      {action && <div className="absolute right-1.5 top-1.5">{action}</div>}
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
        <Kpi label="Today" value={fmtDate(d.today)} action={<SyncDbButton compact onSync={onSync} />} />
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

// ── Month ahead ─────────────────────────────────────────────────────────────────────────────
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const weekLabel = (w: string) => `Week ${Number(w.replace(/\D/g, "")) || w}`;
const dayLabel = (iso: string) => { const [, m, d] = iso.split("-").map(Number); return `${d} ${MON3[m - 1]}`; };

/** ‹ December 2026 › — can't go past the current month (the API has no actuals for it). */
function MonthNavigator({ year, month, onShift, canNext, canPrev = true, years, onYear, className }: {
  className?: string; year: number; month: number; onShift: (dir: -1 | 1) => void; canNext: boolean; canPrev?: boolean;
  /** The years to pick from (the API's), newest first; with them a Year dropdown sits beside the arrows. */
  years?: number[]; onYear?: (y: number) => void;
}) {
  const btn = "grid h-7 w-5 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent";
  const now = istNow();
  const current = year === now.getFullYear() && month === now.getMonth();
  return (
    <div className={cn("inline-flex items-center gap-1 rounded-[10px] border bg-card p-0.5 text-[12px]", className)}>
      <button type="button" aria-label="Previous month" className={btn} disabled={!canPrev} onClick={() => onShift(-1)}><ChevronLeft className="h-3.5 w-3.5" /></button>
      {/* With the Year dropdown beside it, the label is just the month ("Current Month, December"). */}
      <span className="flex-1 whitespace-nowrap px-1 text-center font-semibold">{current ? "Current Month, " : ""}{MONTHS[month]}{years?.length ? "" : ` ${year}`}</span>
      <button type="button" aria-label="Next month" className={btn} disabled={!canNext} onClick={() => onShift(1)}><ChevronRight className="h-3.5 w-3.5" /></button>
      {years && onYear && years.length > 0 && (
        <Select value={String(year)} onValueChange={(v) => onYear(Number(v))}>
          <SelectTrigger aria-label="Year" className="h-7 w-auto gap-1 px-2 border-0 border-l rounded-none text-[12px] font-semibold"><SelectValue /></SelectTrigger>
          <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
        </Select>
      )}
    </div>
  );
}

/** Weekly / Daily switch on a chart card. */
function Seg<T extends string>({ value, opts, onChange, className }: { value: T; opts: { id: T; label: string }[]; onChange: (v: T) => void; className?: string }) {
  return (
    // Framed like the month picker, so both are the same height; the buttons are the same width.
    <div className={cn("inline-flex items-center gap-0.5 rounded-[10px] border bg-card p-0.5", className)}>
      {opts.map((o) => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)}
          className={cn("h-7 min-w-[58px] flex-1 rounded-md px-2 text-[12px] font-semibold", o.id === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
type Grain = "weekly" | "daily";
// Daily first (and the default); weekly charts show every week's name (label step 1).
const GRAINS: { id: Grain; label: string }[] = [{ id: "daily", label: "Daily" }, { id: "weekly", label: "Weekly" }];

function MonthAheadView() {
  const now = istNow();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [type, setType] = useState<TotalDemandType>("average");
  const q = useMonthAheadDemandAnalytics(ym.y, MONTHS[ym.m], type);
  // The years with actual demand and the first stored day, from the API (demand-analytics/long-term:
  // years, data_from), for the Year dropdown and how far back the arrows go.
  const lt = useLongTermDemandAnalytics(true);
  const years = [...(lt.data?.years ?? [])].sort((a, b) => b - a);
  const from = lt.data?.dataFrom;
  const cap = now.getFullYear() * 12 + now.getMonth();
  const floor = from ? Number(from.slice(0, 4)) * 12 + Number(from.slice(5, 7)) - 1 : -Infinity;
  const at = ym.y * 12 + ym.m;
  const go = (t: number) => { const v = Math.max(floor, Math.min(cap, t)); setYm({ y: Math.floor(v / 12), m: v % 12 }); };
  const shift = (dir: -1 | 1) => go(at + dir);
  // A new year keeps the month (moved to the nearest month with data, e.g. this year's current month).
  const pickYear = (y: number) => go(y * 12 + ym.m);
  const nav = <MonthNavigator year={ym.y} month={ym.m} canNext={at < cap} canPrev={at > floor} onShift={shift} years={years.length ? years : undefined} onYear={pickYear} />;
  // While the Sum / Average switch reloads, keep showing the month already on screen.
  const shown = q.data ?? (q.stale && q.stale.year === ym.y && q.stale.month === MONTHS[ym.m] ? q.stale : null);
  return (
    <div className={cn("flex flex-col gap-2", FULL)}>
      {q.error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2">
          <p className="flex items-center gap-2 text-[12px] text-amber-800"><AlertTriangle className="h-3.5 w-3.5" />{q.error}</p>
          {nav}
        </div>
      )}
      {!shown ? (q.loading ? <div className="h-72 animate-pulse rounded-xl bg-muted" /> : null)
        : <MonthAheadAnalytics d={shown} nav={nav} onSync={q.sync} type={type} onType={setType} />}
    </div>
  );
}

function MonthAheadAnalytics({ d, nav, onSync, type, onType }: {
  d: MonthAheadDemandAnalytics; nav: ReactNode; onSync: () => Promise<boolean>; type: TotalDemandType; onType: (v: TotalDemandType) => void;
}) {
  // One Weekly / Daily switch, next to the month picker, for the Peak, Average, Total Demand and Growth
  // charts (Daily by default). The Load Curve is per week in the API.
  const [grain, setGrain] = useState<Grain>("daily");
  const peakGrain = grain, avgGrain = grain, growthGrain = grain;
  const tag = `${d.month} ${d.year}`;
  const weekRange = (w: MonthAheadDemandAnalytics["weeks"][number]) => `${weekLabel(w.week)} (${dayLabel(w.from)} – ${dayLabel(w.to)})`;
  const peakLegend: LegendItem[] = [
    { key: "Peak", label: "Peak", color: lg("actual"), mark: "bar" },
    { key: "Lowest", label: "Lowest", color: lg("systemForecast"), mark: "bar" },
  ];
  const avgLegend: LegendItem[] = [{ key: "Average", label: "Average", color: lineColor(tag, 0), mark: "line" }];
  const weekKeys = d.weeks.map((w) => w.week);
  // Weeks the API has a load curve for (a week still to come, e.g. week05 with 0 days, is left out).
  const curveWeeks = d.weeks.map((w, i) => ({ w, i })).filter(({ w }) => d.loadCurve.some((b) => b.byWeek[w.week] != null));
  const weekLegend: LegendItem[] = curveWeeks.map(({ w, i }) => ({ key: w.week, label: weekLabel(w.week), color: lineColor(w.week, i), mark: "line" }));
  const growthLegend: LegendItem[] = [
    { key: "Surplus", label: "Surplus", color: lg("surplus"), mark: "bar" },
    { key: "Deficit", label: "Deficit", color: lg("deficit"), mark: "bar" },
    { key: "No change", label: "No change", color: lg("otherItems"), mark: "bar" },
  ];
  const curveCats = d.loadCurve.map((b) => b.time.slice(0, 5));
  // Growth rows the API has a change for (the days / weeks still to come have none).
  const growth = (growthGrain === "weekly" ? d.growthWeekly : d.growthDaily).filter((g) => g.pct != null);
  const gLabel = (g: MonthGrowth) => growthGrain === "weekly"
    ? `W${Number(g.from.replace(/\D/g, ""))}→W${Number(g.to.replace(/\D/g, ""))}`
    : `${Number(g.from.replace(/\D/g, ""))}→${Number(g.to.replace(/\D/g, ""))}`;
  const gLong = (g: MonthGrowth) => growthGrain === "weekly" ? `${weekLabel(g.from)} → ${weekLabel(g.to)}` : `${dayLabel(dayIso(d, g.from))} → ${dayLabel(dayIso(d, g.to))}`;
  const tone = (v: number | null) => (v == null ? "" : v >= 0 ? "text-emerald-600" : "text-rose-600");

  return (
    <>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <div className="relative rounded-xl border bg-card px-3 py-2">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">Month</div>
          {/* The whole tile width: the month picker grows, Weekly / Daily takes a third. */}
          <div className="mt-1 flex w-full flex-nowrap items-center gap-1.5 [&>*:first-child]:flex-[2]">{nav}<Seg className="flex-1" value={grain} opts={GRAINS} onChange={setGrain} /></div>
        </div>
        <Kpi label="State" value={d.state} />
        <Kpi label="Data till" value={fmtDate(d.dataTill)} />
        <Kpi label="Today" value={fmtDate(d.today)} action={<SyncDbButton compact onSync={onSync} />} />
      </div>

      <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[340px]">
        <ChartCard title="Peak and Lowest Demand" note={`highest and lowest block of each ${peakGrain === "weekly" ? "week" : "day"} · ${tag}`} legend={peakLegend}>
          {(h, hidden, onChart) => {
            const rows = peakGrain === "weekly"
              ? d.weeks.map((w) => ({ cat: weekLabel(w.week), head: weekRange(w), peak: w.peak, lowest: w.lowest }))
              : d.days.map((x) => ({ cat: dayLabel(x.date), head: fmtDate(x.date), peak: x.peak, lowest: x.lowest }));
            const base = baseOptions(h, rows.map((r) => r.cat), (i) => rows[i]?.head ?? "", onChart, peakGrain === "daily" ? 2 : 1);
            const series = showing<any>([
              { type: "column", name: "Peak", color: lg("actual"), borderRadius: 3, data: rows.map((r) => r.peak) },
              { type: "column", name: "Lowest", color: lg("systemForecast"), borderRadius: 3, data: rows.map((r) => r.lowest) },
            ], hidden);
            // Bars from 0, so Lowest reads as a bar next to Peak (one month's values sit close together).
            return <Chart options={{ ...base, yAxis: { ...(base.yAxis as object), ...autoAxis([...series, { data: [0] }]) }, series }} />;
          }}
        </ChartCard>
        <ChartCard title="Average Demand" note={`each ${avgGrain === "weekly" ? "week" : "day"}'s average · ${tag}`} legend={avgLegend}>
          {(h, hidden, onChart) => {
            const rows = avgGrain === "weekly"
              ? d.weeks.map((w) => ({ cat: weekLabel(w.week), head: weekRange(w), v: w.avg }))
              : d.days.map((x) => ({ cat: dayLabel(x.date), head: fmtDate(x.date), v: x.avg }));
            const base = baseOptions(h, rows.map((r) => r.cat), (i) => rows[i]?.head ?? "", onChart, avgGrain === "daily" ? 2 : 1);
            const series = showing<any>([{
              type: "areaspline", name: "Average", color: lineColor(tag, 0), lineWidth: 3, fillOpacity: 0.1, threshold: null,
              marker: { enabled: true, radius: 3.5, symbol: "circle", lineWidth: 1.5, lineColor: "#ffffff" }, data: rows.map((r) => r.v),
            }], hidden);
            return <Chart options={{ ...base, yAxis: { ...(base.yAxis as object), ...autoAxis(series) }, series }} />;
          }}
        </ChartCard>
      </div>

      <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[340px]">
        <ChartCard title="Load Curve" note={`each week's average per 15-min block · ${tag}`} legend={weekLegend}>
          {(h, hidden, onChart) => {
            // Like Long term's: the latest week with data bold in front with a light fill, the week
            // before a bit lighter, older weeks thin and faded behind.
            const base = baseOptions(h, curveCats, (i) => `Block ${i + 1} (${d.loadCurve[i]?.time ?? ""})`, onChart, 8);
            const withData = curveWeeks.map(({ w }) => w.week);
            const series = showing<any>(curveWeeks.map(({ w, i }) => {
              const age = withData.length - 1 - withData.indexOf(w.week);
              const latest = age === 0;
              return {
                type: latest ? "areaspline" : "spline", name: w.week, color: lineColor(w.week, i), data: d.loadCurve.map((b) => b.byWeek[w.week] ?? null),
                lineWidth: latest ? 3 : age === 1 ? 2 : 1.5, opacity: latest ? 1 : age === 1 ? 0.85 : 0.55, zIndex: weekKeys.length - age,
                ...(latest ? { fillOpacity: 0.1, threshold: null } : {}), marker: { enabled: false }, states: { hover: { lineWidthPlus: 1 } },
              };
            }), hidden);
            return <Chart options={{
              ...base, yAxis: { ...(base.yAxis as object), ...autoAxis(series) }, series,
              tooltip: { ...(base.tooltip as object), formatter(this: any) {
                return supplyTooltipHtml(`Block ${this.points[0].point.index + 1} (${d.loadCurve[this.points[0].point.index]?.time ?? ""})`,
                  this.points.filter((p: any) => p.y != null).map((p: any) => ({ name: weekLabel(p.series.name), color: p.color, value: p.y })));
              } },
            }} />;
          }}
        </ChartCard>
        <MonthTotalCard d={d} grain={grain} type={type} onType={onType} />
      </div>

      {growth.length > 0 && (
        <div className="grid gap-2 lg:h-[380px] lg:grid-cols-2 max-lg:auto-rows-[minmax(340px,auto)]">
          <ChartCard title={growthGrain === "weekly" ? "Week-on-Week Growth" : "Day-on-Day Growth"} note={`against the previous ${growthGrain === "weekly" ? "week" : "day"} · ${tag}`} legend={growthLegend}>
            {(h, hidden, onChart) => {
              const base = baseOptions(h, growth.map(gLabel), (i) => (growth[i] ? gLong(growth[i]) : ""), onChart, growthGrain === "daily" ? 2 : 1);
              const series = showing<any>([
                { type: "column", name: "Surplus", color: lg("surplus"), borderRadius: 3, data: growth.map((g) => (g.status === "surplus" && g.pct !== 0 ? g.pct : null)) },
                { type: "column", name: "Deficit", color: lg("deficit"), borderRadius: 3, data: growth.map((g) => (g.status === "deficit" && g.pct !== 0 ? g.pct : null)) },
                { type: "column", name: "No change", color: lg("otherItems"), borderRadius: 2, minPointLength: 5, data: growth.map((g) => (g.pct === 0 ? 0 : null)) },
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
            <div className="mb-1 text-[13px] font-bold">{growthGrain === "weekly" ? "Week-on-Week" : "Day-on-Day"} Growth · {tag}<span className="ml-2 text-[11px] font-normal text-muted-foreground">values</span></div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b">
                    <th className={cn(TH, "py-1")}>{growthGrain === "weekly" ? "Weeks" : "Days"}</th>
                    <th className={cn(TH, "py-1 text-right")}>From (MW)</th>
                    <th className={cn(TH, "py-1 text-right")}>To (MW)</th>
                    <th className={cn(TH, "py-1 text-right")}>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {growth.map((g, i) => (
                    <tr key={g.period} className={i % 2 === 0 ? ZEBRA : undefined}>
                      <td className={cn(TDS, "font-medium")}>{gLong(g)}</td>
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

/** "Day07" → that day's date in the shown month (for the growth labels). */
const dayIso = (d: MonthAheadDemandAnalytics, day: string) => `${d.monthFrom.slice(0, 8)}${String(Number(day.replace(/\D/g, ""))).padStart(2, "0")}`;

/** Total Demand of the month (total_demand), in the soft year colours like the Long term treemap.
 *  Weekly: one tile per week. Daily: one column per week (week names under the columns like an x
 *  axis) filled with that week's days; click a week to show its days alone. */
function MonthTotalCard({ d, grain, type, onType }: { d: MonthAheadDemandAnalytics; grain: Grain; type: TotalDemandType; onType: (v: TotalDemandType) => void }) {
  const { isDark, overrides } = useLegendColors();
  const [ref, h] = useBoxHeight<HTMLDivElement>();
  const [focus, setFocus] = useState<string | null>(null); // the week shown alone (Daily)
  useEffect(() => setFocus(null), [d.year, d.month, grain]);
  const measure = type === "sum" ? "Sum" : "Average";
  const daily = grain === "daily";
  const colorAt = (i: number) => colorOf(SEASON_KEYS[i % SEASON_KEYS.length], isDark, overrides);
  const range = (w: MonthAheadDemandAnalytics["weeks"][number]) => `${dayLabel(w.from)} – ${dayLabel(w.to)}`;
  const points: any[] = [];
  if (!daily) {
    d.weeks.forEach((w, i) => {
      if (w.total != null && w.total > 0) points.push({
        id: w.week, name: weekLabel(w.week), value: w.total, sortIndex: i, color: colorAt(i),
        custom: { head: `${weekLabel(w.week)} · ${range(w)}`, range: range(w), days: w.days },
      });
    });
  } else {
    d.weeks.forEach((w, i) => {
      if (focus && focus !== w.week) return;
      // The API's days that fall in this week and have a total.
      const days = d.days.filter((x) => x.date >= w.from && x.date <= w.to && x.total != null && x.total > 0);
      if (days.length === 0) return;
      points.push({ id: w.week, name: weekLabel(w.week), color: colorAt(i), sortIndex: i, custom: { week: w.week } });
      days.forEach((x, j) => points.push({
        id: x.date, parent: w.week, name: dayLabel(x.date), value: x.total, sortIndex: j,
        custom: { head: `${dayLabel(x.date)} ${d.year} · ${weekLabel(w.week)}` },
      }));
    });
  }
  const label = { textOutline: "none", color: "#1f2937" };
  const FOOT = daily ? 22 : 0; // room under the plot for the week names (the x axis)
  const options: ChartOptions = {
    chart: {
      animation: false, height: h, spacing: [0, 0, FOOT, 0], backgroundColor: "transparent", style: { fontFamily: "inherit" },
      events: daily ? {
        // Each week's name centred under its column; click it to show that week's days alone, and
        // "‹ All weeks" (or the week again) to go back.
        render(this: any) {
          const chart = this;
          chart.weekHeads?.destroy();
          const g = chart.renderer.g("week-heads").add();
          const y = chart.plotTop + chart.plotHeight + 15;
          const link = (el: any, color: string, go: () => void) => el
            .css({ color, cursor: "pointer" })
            .on("mouseover", () => el.css({ textDecoration: "underline" }))
            .on("mouseout", () => el.css({ textDecoration: "none" }))
            .on("click", go)
            .add(g);
          for (const pt of chart.series[0]?.points ?? []) {
            if (pt.parent || !pt.shapeArgs) continue;
            const el = chart.renderer.text(pt.name, chart.plotLeft + pt.shapeArgs.x + pt.shapeArgs.width / 2, y)
              .attr({ align: "center", title: focus ? "Show all weeks" : `Show ${pt.name} only` })
              .css({ fontSize: "12px", fontWeight: "700", letterSpacing: "0.04em" });
            const wk = pt.custom?.week as string;
            link(el, darker(pt.color, 0.35), () => setFocus((f) => (f ? null : wk)));
          }
          if (focus) {
            const back = chart.renderer.text("‹ All weeks", chart.plotLeft + 4, y).css({ fontSize: "12px", fontWeight: "600" });
            link(back, "#475569", () => setFocus(null));
          }
          chart.weekHeads = g;
        },
      } : undefined,
    },
    title: { text: undefined }, credits: { enabled: false }, accessibility: { enabled: false }, legend: { enabled: false },
    tooltip: {
      useHTML: true, outside: true, hideDelay: 0, animation: false, backgroundColor: "#ffffff", borderColor: GRID, borderRadius: 6, padding: 8,
      formatter(this: any) {
        const p = this.point;
        return `<div style="font-size:13px;line-height:1.5;color:#0f172a">`
          + `<div style="font-size:14px;font-weight:700;margin-bottom:3px">${p.custom?.head ?? p.name}</div>`
          + `<div style="white-space:nowrap"><span style="color:${p.color};font-size:15px;line-height:1">●</span> ${measure}: <b>${mw(p.value)}</b></div>`
          + (p.custom?.days != null ? `<div style="color:#64748b">${p.custom.days} days of data</div>` : "") + `</div>`;
      },
    },
    series: [daily ? {
      // Weeks side by side as columns (in order), each week's days stacked inside.
      type: "treemap", layoutAlgorithm: "stripes", layoutStartingDirection: "vertical", alternateStartingDirection: false, allowTraversingTree: false, animation: false, data: points,
      borderColor: "#ffffff", borderWidth: 3, states: { hover: { brightness: 0.08 } },
      levels: [
        { level: 1, layoutAlgorithm: "stripes", layoutStartingDirection: "vertical", borderWidth: 0, dataLabels: { enabled: false } },
        // One week alone: its days in one row, left to right in date order.
        { level: 2, ...(focus ? { layoutAlgorithm: "stripes", layoutStartingDirection: "vertical", alternateStartingDirection: false } : { layoutAlgorithm: "strip", layoutStartingDirection: "horizontal" }), borderWidth: 3, borderColor: "#ffffff",
          dataLabels: { enabled: true, style: { ...label, fontSize: "11px", fontWeight: "600" },
            formatter(this: any) { return `${this.point.name}<br/><span style="font-weight:400;font-size:10px">${mw(this.point.value)}</span>`; } } },
      ],
    } : {
      type: "treemap", layoutAlgorithm: "squarified", allowTraversingTree: false, animation: false, data: points,
      borderColor: "#ffffff", borderWidth: 3, states: { hover: { brightness: 0.08 } },
      dataLabels: {
        enabled: true, style: { ...label, fontSize: "12px", fontWeight: "700" },
        formatter(this: any) { return `${this.point.name}<br/><span style="font-weight:400;font-size:10.5px">${this.point.custom.range}</span><br/><span style="font-weight:600;font-size:11px">${mw(this.point.value)}</span>`; },
      },
    } as any],
  };
  const per = daily ? (focus ? `per day, ${weekLabel(focus)}` : "per day, by week") : "per week";
  return (
    <div className={CARD}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] font-bold">Total Demand<span className="ml-2 text-[11px] font-normal text-muted-foreground">{measure.toLowerCase()} of actual demand {per} · {d.month} {d.year}</span></div>
        <Pick label="Measure" value={type} opts={TYPE_OPTS} onChange={onType} />
      </div>
      <div ref={ref} className="min-h-0 flex-1">
        {points.length === 0 ? <div className="grid h-full place-items-center text-[12px] text-muted-foreground">No total for this month.</div>
          : h > 0 && <Chart key={`${grain}-${focus ?? "all"}`} options={options} />}
      </div>
    </div>
  );
}
