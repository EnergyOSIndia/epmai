// Planning horizon → Intra-day / Day ahead / Week ahead / Month ahead → Overview: the management snapshot
// for one day, three rows of chart + block table — Weather (chart for one location, a card per location),
// Demand Supply (gap bars, supply, demand, IEX trades; supply by category and by technology) and Market
// Watch IEX (DAM / RTM MCV and MCP; the block's market snapshot). Week / Month load the whole period and
// show its average day (see fetchPeriodOverview).
// Data: overview-Market-supply-routes/{weather, demand-supply, market-watch} (data_id 102100 / 102110 /
// 102120 / 102130), saved in IndexedDB; Sync re-calls the APIs. Clicking a chart picks its block for the tables.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChartOptions } from "@highcharts/react";
import { Chart } from "@/components/chart/HChart";
import { SyncDbButton } from "@/components/SyncDbButton";
import { BlockSelect, DayNavigator } from "@/components/weeksupply/DayControls";
import { WeekNavigator } from "@/components/weeksupply/WeekNavigator";
import { MonthNavigator } from "@/components/weeksupply/MonthNavigator";
import { YearNavigator } from "@/components/weeksupply/SupplyPeriodPage";
import { InteractiveLegend, type LegendItem } from "@/components/dayahead/InteractiveLegend";
import { supplyTooltipHtml, type TipRow } from "@/components/weeksupply/SupplyTooltip";
import { blockRange, currentBlock, getWeekRange, isoOf, monthDays, monthStart, parseIso, todayIso } from "@/components/weeksupply/weekSupplyData";
import { cachedJson } from "@/lib/idbCache";
import { cn } from "@/lib/utils";
import { Cloud, CloudSun, Sun } from "lucide-react";
import { toWeatherDay, weatherSummary, type Weather, type WeatherDay } from "@/lib/dayahead";
import type { WeatherBlocks } from "@/store/features/demandTypes";
import { colorOf, lg } from "@/theme/legendColors";
import { useLegendColors } from "@/theme/LegendColorsProvider";
import { OVERVIEW_CACHE, fetchMarketOverview, fetchPeriodOverview, placeOf, purgeOldOverviewCache, type OvDsBlock, type MarketOverview, type OverviewDataId, type OvSide, type PeriodView, type OvWeatherReading } from "@/data/marketOverview";

/* eslint-disable @typescript-eslint/no-explicit-any -- Highcharts callback contexts */

const BLOCKS = 96;
const AXIS = { color: "#64748b", fontSize: "10px" };
const GRID = "#e2e8f0";
const BAND = "rgba(124,58,237,0.10)"; // the picked block (UI chrome, not a series)
const WB_KEYS = ["cloudCover", "relativeHumidity", "temperature", "temperatureDewPoint", "temperatureFeelsLike", "windGust", "windSpeed"] as const;
const CATS = Array.from({ length: BLOCKS }, (_, b) => String(b + 1)); // block numbers, like the Demand charts
const f2 = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Height of an element, kept up to date (the charts fill their card). */
function useBoxHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setH(Math.floor(e.contentRect.height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, h] as const;
}

/** Shared Highcharts options: 96 blocks on x, the picked block shaded (light pink), click picks a block. */
function baseOptions({ height, block, onPick, yAxis, onChart }: {
  height: number; block: number; onPick: (b: number) => void; yAxis: any[]; onChart?: (c: any) => void;
}): ChartOptions {
  return {
    chart: {
      animation: false, height, spacing: [6, 4, 4, 2], backgroundColor: "transparent", style: { fontFamily: "inherit" }, alignTicks: false,
      // Hands the chart to its card, which highlights a series while its legend key is hovered.
      events: { render(this: any) { onChart?.(this); } },
    },
    title: { text: undefined },
    credits: { enabled: false },
    accessibility: { enabled: false },
    // The legend is the Demand page's chip legend under the chart (ChartCard).
    legend: { enabled: false },
    xAxis: {
      categories: CATS,
      tickInterval: 2,
      tickLength: 0,
      labels: { style: { ...AXIS, fontSize: "9.5px" }, autoRotation: [0], rotation: 0 },
      crosshair: { color: GRID },
      plotBands: [{ from: block - 0.5, to: block + 0.5, color: BAND, zIndex: 0 }],
    },
    yAxis: yAxis.map((a) => ({ gridLineDashStyle: "Dash", gridLineColor: GRID, labels: { style: AXIS }, ...a, title: { ...a.title, style: AXIS } })),
    tooltip: { shared: true, useHTML: true, outside: true, hideDelay: 0, animation: false, backgroundColor: "#ffffff", borderColor: GRID, borderRadius: 6, padding: 8 },
    plotOptions: {
      series: {
        animation: false, marker: { enabled: false }, states: { inactive: { enabled: false } }, cursor: "pointer",
        point: { events: { click(this: any) { onPick(this.index); } } },
      },
      column: { borderWidth: 0, groupPadding: 0.05, pointPadding: 0.05 },
    },
  };
}

/** Forecast data (a Week / Month / Year's remaining days): lines dotted, areas and bars lighter, so
 *  it reads apart from actuals, which stay solid. */
function styled(forecast: boolean, series: any[]): any[] {
  if (!forecast) return series;
  return series.map((s) =>
    s.type === "line" || s.type === "spline" ? { ...s, dashStyle: "ShortDot" }
      : s.type === "area" ? { ...s, dashStyle: "ShortDot", fillOpacity: s.fillOpacity ? Math.min(s.fillOpacity, 0.2) : s.fillOpacity }
        : s.type === "column" ? { ...s, opacity: 0.55 } : s);
}

/** Tooltip rows for the series that have a value at this block (hidden series left out). */
function tipRows(points: any[]): TipRow[] {
  // Sells are drawn below zero; the tooltip shows the volume itself.
  // A "bridge" point only joins a forecast series to the actual one; it is not shown twice.
  return points.filter((p) => p.y != null && !p.point.options?.custom?.bridge).map((p) => ({ name: p.series.name, color: p.color, value: p.series.options.custom?.abs ? Math.abs(p.y) : p.y }));
}

/** Fades every series but `key`'s (null: all back to normal) — the legend's hover highlight. Bar pieces
 *  carry their own key per point (RTM / DAM share one bar). */
function highlight(chart: any, key: string | null) {
  if (!chart?.series) return;
  const dim = 0.15;
  for (const s of chart.series) {
    if (s.options.custom?.bar) {
      for (const p of s.points ?? []) p.graphic?.attr({ opacity: !key || p.options?.custom?.key === key ? 1 : dim });
      continue;
    }
    const name = s.linkedParent?.name ?? s.name;
    const op = !key || name === key ? 1 : dim;
    s.group?.attr({ opacity: op });
    s.markerGroup?.attr({ opacity: op });
  }
}

/** A chart card like the Demand page's: bold title (and an optional control and summary row), the
 *  Highcharts chart, its legend underneath — click a key to hide / show, hover it to highlight. */
function ChartCard({ title, note, action, head, legend, startHidden = [], children }: {
  title: ReactNode; note?: string; action?: ReactNode; head?: ReactNode; legend: LegendItem[]; startHidden?: string[];
  children: (h: number, hidden: Set<string>, onChart: (c: any) => void) => ReactNode;
}) {
  const [ref, h] = useBoxHeight<HTMLDivElement>();
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(startHidden));
  const toggle = (k: string) => setHidden((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const chartRef = useRef<any>(null);
  const onChart = useCallback((c: any) => { chartRef.current = c; }, []);
  return (
    <div className={CARD}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] font-bold">{title}{note && <span className="ml-2 text-[11px] font-normal text-muted-foreground">{note}</span>}</div>
        {action}
      </div>
      {head}
      <div ref={ref} className="min-h-0 flex-1">{h > 0 && children(h, hidden, onChart)}</div>
      <div className="mt-1"><InteractiveLegend items={legend} hidden={hidden} onToggle={toggle} variant="line" onHover={(k) => highlight(chartRef.current, k)} /></div>
    </div>
  );
}

/** A table card like the Demand page's (Forecast Error Analysis, Period Breakdown). */
function TableCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={CARD}>
      <div className="mb-2 text-[13px] font-bold">{title}</div>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </div>
  );
}

/** Series shown unless their legend item is hidden (a faded forecast series follows its main one). */
const showing = <T extends { name?: string; linkedTo?: string }>(series: T[], hidden: Set<string>): T[] =>
  series.map((x) => ({ ...x, visible: !hidden.has(x.linkedTo ? series.find((y) => (y as any).id === x.linkedTo)?.name ?? "" : x.name ?? "") }));

const Skeleton = () => <div className="h-full animate-pulse rounded-md bg-muted" />;
const Empty = ({ text = "No data for this date" }: { text?: string }) => <p className="py-8 text-center text-[12px] text-muted-foreground">{text}</p>;
const CARD = "flex h-full min-h-0 min-w-0 flex-col rounded-xl border bg-card p-3";
const TH = "px-2 py-1.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground";
const TD = "px-2 py-2 text-[12px]";
const ZEBRA = "bg-muted/50";

/** The Overview's horizons: Intra-day and Day ahead show one day; Week ahead (Mon–Sun), Month ahead
 *  and Year ahead show the period's average day (the API averages it). */
export type OverviewHorizon = "id" | "da" | "wk" | "mo" | "yr";
const DATA_ID: Record<OverviewHorizon, OverviewDataId> = { id: 102100, da: 102110, wk: 102120, mo: 102130, yr: 102140 };
const PERIOD_TITLE: Partial<Record<OverviewHorizon, string>> = { wk: "Week", mo: "Month", yr: "Year" };
const MON_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "21 Dec", "22 – 27 Dec" or "1 Jan – 21 Dec" (the dropdown's names: the days each choice averages). */
const dayRange = (a: string, b: string) => {
  const [, am, ad] = a.split("-").map(Number), [, bm, bd] = b.split("-").map(Number);
  if (a >= b) return `${bd} ${MON_SHORT[bm - 1]}`;
  return am === bm ? `${ad} – ${bd} ${MON_SHORT[bm - 1]}` : `${ad} ${MON_SHORT[am - 1]} – ${bd} ${MON_SHORT[bm - 1]}`;
};
const addDays = (iso: string, n: number) => { const d = parseIso(iso); d.setDate(d.getDate() + n); return isoOf(d); };

/** The picked day's slice of a period's data (every chart / table reads `data[0]`). */
function dayOf(o: MarketOverview, date: string): MarketOverview {
  const one = <T extends { date: string }>(rows: T[]) => rows.filter((r) => r.date === date);
  return {
    weather: { ...o.weather, data: one(o.weather.data) },
    demandSupply: { ...o.demandSupply, data: one(o.demandSupply.data) },
    marketWatch: { ...o.marketWatch, data: one(o.marketWatch.data), market_snapshot: one(o.marketWatch.market_snapshot) },
  };
}

export function IntradayOverviewPage() {
  return <MarketOverviewPage horizon="id" />;
}

export function MarketOverviewPage({ horizon }: { horizon: OverviewHorizon }) {
  const today = todayIso();
  // The picked day; the period (one day, its Mon–Sun week or its month) follows from it.
  // Day ahead opens on tomorrow, the others on today.
  const [date, setDate] = useState(() => (horizon === "da" ? addDays(today, 1) : today));
  const isToday = date === today;
  const [block, setBlock] = useState(() => currentBlock());
  // "now" for the charts: the current block today; −1 on a later day (its supply is all forecast, dotted).
  // Week / Month / Year show the period's average day (no "now": it is not one date).
  const avg = horizon === "wk" || horizon === "mo" || horizon === "yr";
  const now = avg ? null : isToday ? currentBlock() : date > today ? -1 : null;
  const { from, to } = useMemo(() => {
    if (horizon === "wk") { const w = getWeekRange(parseIso(date)).days; return { from: isoOf(w[0]), to: isoOf(w[6]), days: w }; }
    if (horizon === "mo") { const m = monthDays(monthStart(parseIso(date))); return { from: isoOf(m[0]), to: isoOf(m[m.length - 1]), days: m }; }
    if (horizon === "yr") {
      const y = parseIso(date).getFullYear();
      const n = Math.round((new Date(y + 1, 0, 1).getTime() - new Date(y, 0, 1).getTime()) / 86400000);
      return { from: `${y}-01-01`, to: `${y}-12-31`, days: Array.from({ length: n }, (_, i) => new Date(y, 0, 1 + i)) };
    }
    return { from: date, to: date, days: [parseIso(date)] };
  }, [horizon, date]);
  // A new period opens on today when it holds today, else on its first day.
  const openPeriod = (first: Date, last: Date) => { const a = isoOf(first), b = isoOf(last); setDate(a <= today && today <= b ? today : a); };
  const nav = (() => {
    if (horizon === "wk") {
      const mon = getWeekRange(parseIso(date)).monday;
      const max = getWeekRange(parseIso(addDays(today, 14))).monday; // up to the week after next
      const shift = (dir: -1 | 1) => { const w = getWeekRange(parseIso(addDays(isoOf(mon), dir * 7))); openPeriod(w.days[0], w.days[6]); };
      return <WeekNavigator monday={mon} canNext={mon < max} onShift={shift} />;
    }
    if (horizon === "mo") {
      const first = monthStart(parseIso(date));
      const cur = monthStart(parseIso(today));
      const max = new Date(cur.getFullYear(), cur.getMonth() + 3, 1); // up to three months ahead
      const shift = (dir: -1 | 1) => { const m = monthDays(new Date(first.getFullYear(), first.getMonth() + dir, 1)); openPeriod(m[0], m[m.length - 1]); };
      return <MonthNavigator first={first} canNext={first < max} onShift={shift} />;
    }
    if (horizon === "yr") {
      // A calendar year (the API takes only whole years); up to next year (forecast only).
      const y = parseIso(date).getFullYear(), max = parseIso(today).getFullYear() + 1;
      const shift = (dir: -1 | 1) => { const n = y + dir; openPeriod(new Date(n, 0, 1), new Date(n, 11, 31)); };
      return <YearNavigator year={y} canNext={y < max} onShift={shift} />;
    }
    // Intra-day: yesterday to tomorrow. Day ahead: a week either side of today.
    const [minDay, maxDay] = horizon === "id" ? [addDays(today, -1), addDays(today, 1)] : [addDays(today, -7), addDays(today, 7)];
    return <DayNavigator date={date} onChange={(d) => setDate(d < minDay ? minDay : d > maxDay ? maxDay : d)} canNext={date < maxDay} canPrev={date > minDay} />;
  })();

  const dataId = DATA_ID[horizon];
  // Week / Month / Year: average the days so far (default) or the days still to come.
  const [view, setView] = useState<PeriodView>("sofar");
  // The choice is only for the running period: a later one is all remaining days (forecasts), an
  // earlier one all days so far (actuals).
  const isCurrent = from <= today && today <= to, isFuture = from > today;
  const activeView: PeriodView = isCurrent ? view : isFuture ? "remaining" : "sofar";
  // Forecast data (the remaining days) is drawn dotted / lighter; actuals solid.
  const forecastStyle = avg && activeView === "remaining";
  const key = `${OVERVIEW_CACHE}${avg ? `-period-avg-${activeView}` : ""}:${dataId}:${from}:${to}`;
  const [res, setRes] = useState<{ key: string; data: MarketOverview | null; error: string | null } | null>(null);
  // Copies saved under an older API shape (fields the APIs no longer send) are dropped once.
  useEffect(() => { void purgeOldOverviewCache(); }, []);
  const load = useCallback((sync: boolean) => cachedJson(key, () => (avg ? fetchPeriodOverview(from, to, dataId as 102120 | 102130 | 102140, activeView) : fetchMarketOverview(from, to, dataId)), sync), [key, from, to, dataId, avg, activeView]);
  useEffect(() => {
    let alive = true;
    load(false).then(
      ({ value }) => { if (alive) setRes({ key, data: value, error: null }); },
      (e: Error) => { if (alive) setRes({ key, data: null, error: e.message }); },
    );
    return () => { alive = false; };
  }, [load, key]);
  // A saved copy of a period that holds today goes stale as the day goes on: re-check the APIs once.
  const holdsToday = from <= today && today <= to;
  const synced = useRef<string | null>(null);
  useEffect(() => {
    if (!holdsToday || res?.key !== key || synced.current === key) return;
    synced.current = key;
    load(true).then(({ value, changed }) => { if (changed) setRes({ key, data: value, error: null }); }, () => { /* keep the saved copy */ });
  }, [holdsToday, res, key, load]);
  const sync = useCallback(async () => {
    const { value, changed } = await load(true);
    setRes({ key, data: value, error: null });
    return changed;
  }, [load, key]);
  const loading = res?.key !== key;
  const period = loading ? null : res?.data ?? null;
  // Week / Month / Year: the period's average day comes as one row (fetchPeriodOverview).
  const data = useMemo(() => (!period ? null : avg ? period : dayOf(period, date)), [period, avg, date]);
  const hasMw = !!data?.marketWatch.data[0]?.blocks.some((b) => b.dam_mcp != null || b.dam_mcv != null || b.rtm_mcp != null || b.rtm_mcv != null);

  // Weather: the chart shows one location; the first one until another is picked (card click or select).
  const wBlocks = data?.weather.data[0]?.blocks ?? [];
  const locations = useMemo(() => Object.keys(wBlocks[0]?.weather ?? {}).sort((a, b) => placeOf(a).localeCompare(placeOf(b))), [wBlocks]);
  const [loc, setLoc] = useState<string | null>(null);
  const location = loc && locations.includes(loc) ? loc : locations[0] ?? null;
  // The same shape the Demand page's weather card takes (hourly averages per location).
  const weather = useMemo((): Weather => {
    const days: Record<string, WeatherDay> = {};
    for (const l of locations) {
      const wb = {} as WeatherBlocks;
      for (const k of WB_KEYS) wb[k] = Object.fromEntries(wBlocks.flatMap((b, i) => { const v = b.weather[l]?.[k]; return v == null ? [] : [[String(i + 1), v]]; }));
      const d = toWeatherDay(wb);
      if (d) days[l] = d;
    }
    return { locations: Object.keys(days), days, loading, error: loading ? null : res?.error ?? null };
  }, [locations, wBlocks, loading, res?.error]);
  // The weather chart's demand: the weather route's own actual and forecast demand, per hour (the
  // average of the hour's blocks that have one) — only what that route sends.
  // The weather chart's demand: actual up to the current block, the forecast after it (dotted, joined
  // to the actual). Today (or the running Week / Month / Year on "Till Today"): split at the current
  // block; an earlier day / period: all actual; a later one, or "Rest of …": all forecast (the
  // remaining days' forecast from demand-supply/remaining).
  const [actualHourly, forecastHourly] = useMemo(() => {
    type B = { actual_demand?: number | null; forecasted_demand?: number | null };
    const hourly = (vals: (number | null | undefined)[]) => Array.from({ length: 24 }, (_, h) => {
      const v = vals.slice(h * 4, h * 4 + 4).filter((x): x is number => x != null);
      return v.length ? r2(v.reduce((a, x) => a + x, 0) / v.length) : null;
    });
    if (avg && activeView === "remaining") return [hourly([]), hourly((data?.demandSupply.data[0]?.blocks ?? []).map((b) => b.forecasted_demand))];
    const running = avg ? isCurrent : date === today;
    const later = avg ? false : date > today;
    const cut = later ? 0 : running ? currentBlock() + 1 : BLOCKS;
    const bl = wBlocks as B[];
    return [hourly(bl.map((b, i) => (i < cut ? b.actual_demand : null))), hourly(bl.map((b, i) => (i >= cut ? b.forecasted_demand : null)))];
  }, [wBlocks, data, avg, activeView, isCurrent, date, today]);
  // Demand Supply's legend lists only the series the route sends (e.g. no Forecast Demand from
  // demand-supply, which has actual values only).
  const dsLegend = useMemo(() => {
    const bl = data?.demandSupply.data[0]?.blocks ?? [];
    const has = (k: keyof OvDsBlock) => bl.some((b) => b[k] != null);
    const field: Record<string, keyof OvDsBlock> = {
      Surplus: "surplus", Deficit: "deficit", Supply: "supply", "Actual Demand": "actual_demand", "Forecast Demand": "forecasted_demand",
      Rostering: "rostering", "RTM Buy": "rtm_buy", "RTM Sell": "rtm_sell", "DAM Buy": "dam_buy", "DAM Sell": "dam_sell",
    };
    return bl.length ? DS_LEGEND.filter((l) => has(field[l.key])) : DS_LEGEND;
  }, [data]);
  const dsHasForecast = dsLegend.some((l) => l.key === "Forecast Demand");

  return (
    // The whole window width, like Market Intelligence's Market Detail.
    <div className="-mx-2 -mt-4 space-y-2 rounded-[10px] border bg-card p-2 lg:-mx-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {nav}
          {avg && isCurrent && (
            <select aria-label="Average of" value={view} onChange={(e) => setView(e.target.value as PeriodView)}
              className="h-7 rounded-md border bg-card px-2 text-[12px] font-medium">
              <option value="sofar">Till Today ({dayRange(from, today)})</option>
              {today < to && <option value="remaining">Rest of {PERIOD_TITLE[horizon]} ({dayRange(addDays(today, 1), to)})</option>}
            </select>
          )}
        </div>
        <div className="flex items-center gap-2">
          <BlockSelect block={block} onChange={setBlock} />
          <SyncDbButton onSync={sync} />
        </div>
      </div>
      {res?.error && !loading && <p className="text-[12px] text-destructive">{res.error}</p>}

      <Row
        chart={
          // The Demand page's weather card (hourly icons, wind bars, summary) in Highcharts, with demand.
          <WeatherPanel weather={weather} date={avg ? "" : date} avg={avg} location={location} locations={locations} onLocation={setLoc}
            actual={actualHourly} forecast={forecastHourly} onPick={setBlock} />
        }
        table={
          <TableCard title={`Weather Forecast Details (${blockRange(block)})`}>
            {loading ? <Empty text="Loading…" /> : !locations.length ? <Empty /> : (
              // Four cards in view (2 × 2, each row half the box), the rest a scroll away; read-only — the
              // chart's location is picked with its own select.
              <div className="grid h-full snap-y snap-mandatory grid-cols-2 gap-2 [grid-auto-rows:calc((100%-0.5rem)/2)]">
                {locations.map((l) => <WeatherTile key={l} name={placeOf(l)} w={wBlocks[block]?.weather[l] ?? null} />)}
              </div>
            )}
          </TableCard>
        }
      />

      <Row
        chart={
          <ChartCard title="Demand Supply" note={dsHasForecast && !avg ? "faded area = forecast gap" : undefined} legend={dsLegend}>
            {(h, hidden, onChart) => loading ? <Skeleton /> : !data?.demandSupply.data[0] ? <Empty /> : <DemandSupplyChart data={data} height={h} block={block} now={now} avg={avg} forecast={forecastStyle} onPick={setBlock} hidden={hidden} onChart={onChart} />}
          </ChartCard>
        }
        table={
          <TableCard title={`Technology Detail (${blockRange(block)})`}>
            {loading ? <Empty text="Loading…" /> : <TechnologyDetail data={data} block={block} />}
          </TableCard>
        }
      />

      <Row
        chart={
          <ChartCard title="Market Watch (IEX)" legend={MW_LEGEND}>
            {(h, hidden, onChart) => loading ? <Skeleton /> : !hasMw ? <Empty text="No market data for this day yet." /> : <MarketWatchChart data={data!} height={h} block={block} now={now} forecast={forecastStyle} onPick={setBlock} hidden={hidden} onChart={onChart} />}
          </ChartCard>
        }
        table={
          <TableCard title={`Market Snapshot (${blockRange(block)})`}>
            {loading ? <Empty text="Loading…" /> : <MarketSnapshot data={data} block={block} />}
          </TableCard>
        }
      />
    </div>
  );
}

/** One row: chart (wide) and its table, a fixed height both fill; stacked on narrow screens. */
const Row = ({ chart, table }: { chart: ReactNode; table: ReactNode }) => (
  <div className="grid gap-2 lg:h-[440px] lg:grid-cols-[minmax(0,2.7fr)_minmax(0,1fr)] max-lg:grid-rows-[400px_minmax(320px,auto)]">
    {chart}
    {table}
  </div>
);

type ChartProps = { data: MarketOverview; height: number; block: number; now: number | null; avg?: boolean; forecast?: boolean; onPick: (b: number) => void; hidden: Set<string>; onChart: (c: any) => void };

const DS_LEGEND: LegendItem[] = [
  { key: "Surplus", label: "Surplus", color: lg("surplus"), mark: "area" },
  { key: "Deficit", label: "Deficit", color: lg("deficit"), mark: "area" },
  { key: "Supply", label: "Supply", color: lg("totalSupply"), mark: "line" },
  { key: "Actual Demand", label: "Actual Demand", color: lg("actual"), mark: "line" },
  { key: "Forecast Demand", label: "Forecast Demand", color: lg("actual"), dashed: true, mark: "line" },
  { key: "Rostering", label: "Rostering", color: lg("rostering"), mark: "area" },
  { key: "RTM Buy", label: "RTM Buy", color: lg("rtmBuy"), mark: "bar" },
  { key: "RTM Sell", label: "RTM Sell", color: lg("rtmSell"), mark: "bar" },
  { key: "DAM Buy", label: "DAM Buy", color: lg("damBuy"), mark: "bar" },
  { key: "DAM Sell", label: "DAM Sell", color: lg("damSell"), mark: "bar" },
];
const MW_LEGEND: LegendItem[] = [
  { key: "DAM MCV", label: "DAM MCV", color: lg("damMcv"), mark: "area" },
  { key: "RTM MCV", label: "RTM MCV", color: lg("rtmMcv"), mark: "bar" },
  { key: "DAM MCP", label: "DAM MCP", color: lg("damMcp"), mark: "line" },
  { key: "RTM MCP", label: "RTM MCP", color: lg("rtmMcp"), dashed: true, mark: "line" },
];

/* ── Weather ─────────────────────────────────────────────────────────────────────────────── */

const WX_LEGEND: LegendItem[] = [
  { key: "Temperature", label: "Temperature", color: lg("temperature"), mark: "line" },
  { key: "Temperature Feels Like", label: "Temperature Feels Like", color: lg("feelsLike"), mark: "line" },
  { key: "Humidity", label: "Humidity", color: lg("humidity"), mark: "line", dashed: true },
  { key: "Wind", label: "Wind", color: lg("windBar"), mark: "bar" },
  { key: "Actual Demand", label: "Actual Demand", color: lg("actual"), mark: "line" },
  { key: "Forecast Demand", label: "Forecast Demand", color: lg("actual"), mark: "line", dashed: true },
];

/** The weather card of the Demand page — summary row, hourly icons on top, wind bars with speed and
 *  gust arrow under them, temperature / feels-like / humidity — drawn with Highcharts,
 *  plus the day's actual demand and, after it, the forecast demand (dotted) on their own MW axis. */
function WeatherPanel({ weather, date, avg = false, note, location, locations, onLocation, actual, forecast, onPick }: {
  avg?: boolean; note?: string;
  weather: Weather; date: string; location: string | null; locations: string[]; onLocation: (id: string) => void;
  actual: (number | null)[]; forecast: (number | null)[]; onPick: (b: number) => void;
}) {
  const day = location ? weather.days[location] : undefined;
  const s = useMemo(() => (day ? weatherSummary(day, date) : null), [day, date]);
  const Icon = !s ? Sun : s.cloud >= 70 ? Cloud : s.cloud >= 35 ? CloudSun : Sun;
  const head = s && (
    <div className="mb-1 flex flex-wrap items-center gap-x-5 gap-y-1">
      <div className="flex items-center gap-2">
        <Icon className="h-7 w-7" color={s.cloud >= 70 ? "#94a3b8" : "#f59e0b"} fill={s.cloud >= 70 ? "none" : "#fbbf24"} />
        <span className="num text-[24px] font-bold leading-none">{s.temp.toFixed(1)}°</span>
        <span className="text-[10px] leading-tight text-muted-foreground"><b className="block font-semibold">{s.label}</b>{s.condition}</span>
      </div>
      <span className="h-6 w-px bg-border" />
      <Stat label="High / Low" value={`${Math.round(s.high)}° / ${Math.round(s.low)}°`} color={lg("temperature")} />
      <Stat label="Humidity" value={s.humidity + "%"} color={lg("humidity")} />
      <Stat label="Max wind" value={String(s.maxWind)} color={lg("wind")} />
      <Stat label="Peak at" value={s.peakAt} />
    </div>
  );
  return (
    <ChartCard title={`${location ? placeOf(location) : ""} Weather`.trim()} note={note} head={head}
      legend={WX_LEGEND.filter((l) => (l.key === "Actual Demand" ? actual.some((v) => v != null) : l.key === "Forecast Demand" ? forecast.some((v) => v != null) : true))}
      action={locations.length > 0 && (
        <select aria-label="Weather location" value={location ?? ""} onChange={(e) => onLocation(e.target.value)}
          className="h-7 rounded-md border bg-card px-2 text-[12px] font-medium">
          {locations.map((l) => <option key={l} value={l}>{placeOf(l)}</option>)}
        </select>
      )}>
      {(h, hidden, onChart) => weather.loading ? <Skeleton /> : !day ? <Empty text="No weather data for this date." />
        : <WeatherChart day={day} date={date} avg={avg} height={h} hidden={hidden} onChart={onChart} actual={actual} forecast={forecast} onPick={onPick} />}
    </ChartCard>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="num text-[15px] font-bold" style={color ? { color } : undefined}>{value}</span>
    </span>
  );
}

function WeatherChart({ day, date, avg = false, height, hidden, onChart, actual, forecast, onPick }: {
  avg?: boolean;
  day: WeatherDay; date: string; height: number; hidden: Set<string>; onChart: (c: any) => void;
  actual: (number | null)[]; forecast: (number | null)[]; onPick: (b: number) => void;
}) {
  // The "hours still to come" shading: the shared legend colour, see-through like the Demand page's.
  const { isDark, overrides } = useLegendColors();
  const aheadFill = useMemo(() => {
    const hex = colorOf("forecastAhead", isDark, overrides).replace("#", "");
    const n = parseInt(hex, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${isDark ? 0.22 : 0.35})`;
  }, [isDark, overrides]);
  const options = useMemo((): ChartOptions => {
    const hrs = day.hours;
    const nowH = date === todayIso() ? Math.floor(currentBlock() / 4) : null;
    // Every axis has the same 5 intervals, so the gridlines (left axis) meet a label on each side.
    // Left: °C and km/h (temperature, feels-like, wind), from 0 (below only when a value is).
    // Right: ONE label column for two scales — demand (MW) fitted to its values, and humidity 0–100 %
    // (its own hidden axis) — each tick reads "18k · 80%", coloured like its line.
    const STEPS = 5;
    const fit = (vals: number[], fromZero: boolean) => {
      if (!vals.length) return null;
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (fromZero) { lo = Math.min(0, lo); hi = Math.max(hi, 1); }
      const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x)), m = x / p; return ([1, 2, 2.5, 4, 5, 6, 8].find((s) => m <= s + 1e-9) ?? 10) * p; };
      let step = nice(Math.max((hi - lo) / STEPS, 1e-6));
      for (let k = 0; k < 6; k++) {
        const min = Math.floor(lo / step) * step;
        if (min + STEPS * step >= hi - 1e-9) return { min, max: min + STEPS * step, tickInterval: step, startOnTick: false, endOnTick: false };
        step = nice(step * 1.01);
      }
      const min = Math.floor(lo / step) * step;
      return { min, max: min + STEPS * step, tickInterval: step, startOnTick: false, endOnTick: false };
    };
    const leftVals = hrs.flatMap((x) => [
      ...(hidden.has("Temperature") ? [] : [x.temp]), ...(hidden.has("Temperature Feels Like") ? [] : [x.feels]),
      ...(hidden.has("Wind") ? [] : [x.wind]),
    ]);
    const left = fit(leftVals.length ? leftVals : [0, 10], true)!;
    const hasActual = actual.some((v) => v != null), hasForecast = forecast.some((v) => v != null);
    const demandVals = [...(hidden.has("Actual Demand") ? [] : actual), ...(hidden.has("Forecast Demand") ? [] : forecast)].filter((v): v is number => v != null);
    const dem = fit(demandVals, false);
    const showHum = !hidden.has("Humidity");
    const [demColor, humColor] = [lg("actual"), lg("humidity")];
    // The dotted forecast starts at the last actual hour, so the two lines join.
    // (An average day draws both whole: its actual covers the days so far, its forecast the rest.)
    // The forecast continues from the last actual hour (dotted); with no actual it is drawn whole.
    const lastAct = actual.reduce<number>((m, v, i) => (v != null ? i : m), -1);
    const last = lastAct === actual.length - 1 ? -1 : lastAct;
    const fc = forecast.map((v, i) => (i === last && hasForecast ? (actual[i] == null ? null : { y: actual[i]!, custom: { bridge: true } }) : i > last ? v : null));
    const firstBlock = (i: number) => i * 4 + 1;
    const gustTurn = (x: { wind: number; gust: number }) => Math.round(Math.min(180, Math.max(0, (x.gust / (x.wind || 1) - 1) * 180)));
    const kfmt = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v));
    return {
      chart: {
        animation: false, height, spacing: [18, 4, 4, 2], backgroundColor: "transparent", style: { fontFamily: "inherit" }, alignTicks: false,
        events: {
          render(this: any) {
            onChart(this);
          },
        },
      },
      title: { text: undefined },
      credits: { enabled: false },
      accessibility: { enabled: false },
      legend: { enabled: false },
      xAxis: [
        {
          categories: hrs.map((x) => x.t), tickLength: 0, lineWidth: 0,
          // Wind speed with a gust arrow (upright when gusts are near the mean, turning ↓ as they reach
          // twice it), then the hour's first block number — as on the Demand page.
          labels: {
            useHTML: true, autoRotation: [0], step: 1,
            formatter(this: any) {
              const x = hrs[this.pos];
              if (!x) return "";
              // The arrow big and in the text colour (dark in light mode), the numbers small and grey.
              return `<div style="text-align:center;line-height:1.2;font-size:9.5px;color:#64748b">${Math.round(x.wind)} <span style="display:inline-block;font-size:16px;font-weight:700;line-height:1;vertical-align:-2px;color:hsl(var(--foreground));transform:rotate(${gustTurn(x)}deg)">↑</span><br/>${firstBlock(this.pos)}</div>`;
            },
          },
          plotBands: nowH == null ? [] : [{ from: nowH - 0.5, to: hrs.length - 0.5, color: aheadFill, zIndex: 0 }],
          crosshair: { color: GRID },
        },
      ],
      yAxis: [
        {
          ...left, title: { text: "°C · km/h", align: "high", rotation: 0, offset: 0, y: -10, x: 0, textAlign: "left", style: AXIS },
          labels: { style: AXIS }, gridLineColor: GRID, gridLineDashStyle: "Dash",
        },
        {
          // Demand's scale; its labels also carry humidity at the same height.
          ...(dem ?? { min: 0, max: 100, tickInterval: 20, startOnTick: false, endOnTick: false }),
          opposite: true, gridLineWidth: 0, visible: !!dem || showHum,
          title: {
            useHTML: true, align: "high", rotation: 0, offset: 0, y: -10, textAlign: "right",
            text: [dem && `<span style="color:${demColor}">MW</span>`, showHum && `<span style="color:${humColor}">%</span>`].filter(Boolean).join(" · "),
            style: { ...AXIS, fontWeight: "600" },
          },
          labels: {
            useHTML: true, align: "left", x: 6,
            formatter(this: any) {
              const a = this.axis, f = (this.value - a.min) / (a.max - a.min || 1);
              const d = dem ? `<span style="color:${demColor}">${kfmt(Math.round(this.value))}</span>` : "";
              const h = showHum ? `<span style="color:${humColor}">${Math.round(f * 100)}%</span>` : "";
              return `<span style="font-size:10px;white-space:nowrap">${[d, h].filter(Boolean).join(" · ")}</span>`;
            },
          },
        },
        // Humidity's own scale (0–100 %), not drawn: its values are read on the labels above.
        { min: 0, max: 100, visible: false },
      ],
      tooltip: {
        shared: true, useHTML: true, outside: true, hideDelay: 0, animation: false, backgroundColor: "#ffffff", borderColor: GRID, borderRadius: 6, padding: 8,
        formatter(this: any) {
          const i = this.points[0].point.index, x = hrs[i], hh = x.t.slice(0, 2);
          const rows: TipRow[] = ([
            ["Wind", "Wind", lg("windBar"), x.wind], ["Wind", "Wind Gust", lg("windGust"), x.gust], ["Humidity", "Humidity", lg("humidity"), x.hum],
            ["Temperature", "Temperature", lg("temperature"), x.temp], ["Temperature Feels Like", "Temperature Feels Like", lg("feelsLike"), x.feels],
            ["Actual Demand", "Actual Demand (MW)", lg("actual"), actual[i]], ["Forecast Demand", "Forecast Demand (MW)", lg("actual"), i > last ? forecast[i] : null],
          ] as const).filter(([k, , , v]) => !hidden.has(k) && v != null).map(([, name, color, value]) => ({ name, color, value: value! }));
          return supplyTooltipHtml(`Block ${firstBlock(i)}–${firstBlock(i) + 3} · ${hh}:00–${String(Number(hh) + 1).padStart(2, "0")}:00`, rows);
        },
      },
      plotOptions: {
        series: {
          animation: false, marker: { enabled: false }, states: { inactive: { enabled: false } }, cursor: "pointer",
          // An hour picks its first block for the tables.
          point: { events: { click(this: any) { onPick(this.index * 4); } } },
        },
        // Wide wind bars, nearly filling each hour (a small gap between them).
        column: { borderWidth: 0, borderRadius: 2, pointPadding: 0.04, groupPadding: 0.03 },
      },
      series: showing<any>([
        { type: "column", name: "Wind", color: lg("windBar"), data: hrs.map((x) => x.wind) },
        { type: "spline", name: "Temperature", color: lg("temperature"), lineWidth: 2, zIndex: 4, data: hrs.map((x) => x.temp) },
        {
          type: "spline", name: "Temperature Feels Like", color: lg("feelsLike"), lineWidth: 2, zIndex: 6, data: hrs.map((x) => x.feels),
          // Each hour's sky on the line: moon at night, sun by day, sun behind cloud when partly cloudy,
          // cloud when cloudy.
          dataLabels: {
            enabled: true, useHTML: true, crop: false, overflow: "allow", allowOverlap: true, align: "center", verticalAlign: "middle", y: 0,
            style: { textOutline: "none" },
            formatter(this: any) {
              const x = hrs[this.point.index];
              if (!x) return "";
              // Emoji, so each shows in its own colours (yellow sun, moon, grey cloud), not the line's.
              const ch = x.cloud >= 70 ? "☁️" : x.day ? (x.cloud >= 35 ? "⛅" : "☀️") : "🌙";
              return `<span style="font-size:19px;line-height:1;font-family:'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif">${ch}</span>`;
            },
          },
        },
        { type: "spline", name: "Humidity", yAxis: 2, color: lg("humidity"), lineWidth: 1.5, dashStyle: "Dash", zIndex: 4, data: hrs.map((x) => x.hum) },
        // Demand a little thicker than the weather lines, so it stands apart.
        ...(hasActual ? [{ type: "line" as const, name: "Actual Demand", yAxis: 1, color: lg("actual"), lineWidth: 3, zIndex: 5, data: actual }] : []),
        ...(hasForecast ? [{ type: "line" as const, name: "Forecast Demand", yAxis: 1, color: lg("actual"), lineWidth: 3, dashStyle: "ShortDot" as const, zIndex: 5, data: fc }] : []),
      ], hidden),
    };
  }, [day, date, avg, height, hidden, onChart, actual, forecast, onPick, aheadFill]);
  return <Chart options={options} />;
}

function WeatherTile({ name, w }: { name: string; w: OvWeatherReading | null }) {
  const rows: [string, string][] = [
    ["Feels like", w?.temperatureFeelsLike == null ? "—" : `${r2(w.temperatureFeelsLike)}°`],
    ["Humidity", w?.relativeHumidity == null ? "—" : `${Math.round(w.relativeHumidity)}%`],
    ["Wind", w?.windSpeed == null ? "—" : `${r2(w.windSpeed)} km/h`],
    ["Gust", w?.windGust == null ? "—" : `${r2(w.windGust)} km/h`],
    ["Cloud", w?.cloudCover == null ? "—" : `${Math.round(w.cloudCover)}%`],
    ["Dew point", w?.temperatureDewPoint == null ? "—" : `${r2(w.temperatureDewPoint)}°`],
  ];
  return (
    <div className="flex min-h-0 snap-start flex-col overflow-hidden rounded-lg border p-2">
      <div className="text-[12px] font-bold">{name}</div>
      <div className="num text-[17px] font-bold leading-tight">{w?.temperature == null ? "—" : `${r2(w.temperature)}°`}</div>
      <dl className="mt-1 space-y-0.5 text-[11px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2"><dt className="text-muted-foreground">{k}</dt><dd className="num">{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

/** Ranges for two y-axes that each fit their own values but put 0 at the same height (so the gap
 *  areas and the bars share one zero line), with round tick steps picked automatically: the number
 *  of ticks below / above zero and each axis's step are chosen to waste the least space. */
function alignZero(l: number[], r: number[]) {
  const ext = (v: number[]) => ({ pos: Math.max(0, ...v), neg: Math.max(0, ...v.map((x) => -x)) });
  const L = ext(l), R = ext(r);
  const nice = (x: number) => {
    if (x <= 0) return 1;
    const p = 10 ** Math.floor(Math.log10(x)), m = x / p;
    // Round steps, fine enough to fit closely (e.g. 30k when the data tops out near 90k).
    return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8].find((x) => m <= x + 1e-9) ?? 10) * p;
  };
  let best: { score: number; k: number; n: number; sl: number; sr: number } | null = null;
  for (let n = 4; n <= 8; n++) {
    for (let k = 0; k <= n; k++) {
      if ((k === 0 && (L.neg || R.neg)) || (k === n && (L.pos || R.pos))) continue;
      const step = (e: { pos: number; neg: number }) => nice(Math.max(k ? e.neg / k : 0, n - k ? e.pos / (n - k) : 0) * 1.04);
      const sl = step(L), sr = step(R);
      const waste = (e: { pos: number; neg: number }, st: number) => 1 - (e.pos + e.neg) / (st * n);
      // The worse axis decides; then the closer overall fit; then fewer ticks.
      const score = Math.max(waste(L, sl), waste(R, sr)) + 0.25 * (waste(L, sl) + waste(R, sr)) + n * 0.001;
      if (!best || score < best.score) best = { score, k, n, sl, sr };
    }
  }
  const b = best!;
  const axis = (st: number) => ({ min: -b.k * st, max: (b.n - b.k) * st, tickInterval: st, startOnTick: false, endOnTick: false });
  return [axis(b.sl), axis(b.sr)] as const;
}

/* ── Demand Supply ───────────────────────────────────────────────────────────────────────── */

function DemandSupplyChart({ data, height, block, now, avg = false, forecast = false, onPick, hidden, onChart }: ChartProps) {
  const options = useMemo((): ChartOptions => {
    const blocks = data.demandSupply.data[0]?.blocks ?? [];
    // Gap: the API's surplus / deficit where there is an actual; supply − forecast after that (faded).
    const gap = blocks.map((b) => {
      if (b.actual_demand != null || avg) return { v: b.surplus ? b.surplus : b.deficit ?? null, actual: true };
      if (b.supply != null && b.forecasted_demand != null) return { v: r2(b.supply - b.forecasted_demand), actual: false };
      return { v: null, actual: false };
    });
    const pick = (pos: boolean, actual: boolean) => gap.map((g) => (g.v != null && g.actual === actual && (pos ? g.v > 0 : g.v < 0) ? g.v : null));
    // The forecast (dotted) series start at the last actual block, so solid and dotted join with no gap.
    const lastActual = avg ? -1 : blocks.reduce((m, b, i) => (b.actual_demand != null ? i : m), -1);
    const bridge = (vals: (number | null)[], at: number | null): (number | null | { y: number; custom: { bridge: true } })[] =>
      lastActual >= 0 && at != null && vals[lastActual] == null ? vals.map((v, i) => (i === lastActual ? { y: at, custom: { bridge: true } } : v)) : vals;
    const gapAt = lastActual >= 0 ? gap[lastActual].v : null;
    const col = (k: "rtm_buy" | "rtm_sell" | "dam_buy" | "dam_sell" | "supply" | "actual_demand" | "forecasted_demand" | "rostering") => blocks.map((b) => b[k] ?? null);
    // Each axis fits what is shown on it (hiding a series re-fits it), and both share one zero line.
    const on = (n: string) => !hidden.has(n);
    const nums = (a: (number | null)[]) => a.filter((v): v is number => v != null);
    // RTM and DAM are stacked (added) on one bar, so a bar reaches their total.
    const buys = blocks.map((b) => (on("RTM Buy") ? b.rtm_buy ?? 0 : 0) + (on("DAM Buy") ? b.dam_buy ?? 0 : 0));
    const sells = blocks.map((b) => -((on("RTM Sell") ? b.rtm_sell ?? 0 : 0) + (on("DAM Sell") ? b.dam_sell ?? 0 : 0)));
    const lineVals = (names: readonly ("Supply" | "Actual Demand" | "Forecast Demand")[]) => names
      .filter(on).flatMap((n) => nums(col(({ Supply: "supply", "Actual Demand": "actual_demand", "Forecast Demand": "forecasted_demand" } as const)[n])));
    // Rostering as on the Demand page: a band from demand (the actual, else the forecast) up to
    // demand + rostering — drawn as a see-through base stacked under the rostering amount.
    const rostBase = blocks.map((b) => (b.rostering == null ? null : b.actual_demand ?? b.forecasted_demand));
    const rostTop = blocks.map((b, i) => (rostBase[i] == null || b.rostering == null ? null : rostBase[i]! + b.rostering));
    // Supply and Demand (actual, and its forecast continuation) and the rostering band read on the right axis with the gap.
    const rightLines = [...lineVals(["Supply", "Actual Demand", "Forecast Demand"]), ...(on("Rostering") ? nums(rostTop) : [])], leftLines: number[] = [];
    const gaps = nums(gap.map((g) => g.v)).filter((v) => (v > 0 ? on("Surplus") : on("Deficit")));
    const [left, right] = alignZero([...buys, ...sells, ...leftLines], [...gaps, ...rightLines]);
    const base = baseOptions({
      height, block, onPick, onChart,
      yAxis: [
        { title: { text: "MW" }, ...left, plotLines: [{ value: 0, color: "#94a3b8", width: 1, zIndex: 2 }] },
        { title: { text: "Gap · Supply · Demand (MW)" }, opposite: true, gridLineWidth: 0, ...right },
      ],
    });
    return {
      ...base,
      // Surplus / Deficit as areas on the right (gap) axis; IEX buy / sell bars (buys up, sells down;
      // RTM and DAM stacked on one bar) and the Supply / Demand / Rostering lines on the left; one shared zero line.
      // After "Now" the lines go dashed.
      plotOptions: { ...base.plotOptions, area: { lineWidth: 1.5, threshold: 0 }, column: { ...base.plotOptions!.column, stacking: "normal", groupPadding: 0.1, pointPadding: 0 } },
      tooltip: {
        ...base.tooltip,
        formatter(this: any) {
          const i = this.points[0].point.index, b = blocks[i];
          const bars: TipRow[] = ([["RTM Buy", lg("rtmBuy"), b.rtm_buy], ["RTM Sell", lg("rtmSell"), b.rtm_sell], ["DAM Buy", lg("damBuy"), b.dam_buy], ["DAM Sell", lg("damSell"), b.dam_sell]] as const)
            .filter(([n, , v]) => on(n) && v != null).map(([name, color, value]) => ({ name, color, value: value! }));
          const rost: TipRow[] = on("Rostering") && b.rostering != null ? [{ name: "Rostering", color: lg("rostering"), value: b.rostering }] : [];
          return supplyTooltipHtml(`Block ${i + 1} (${blockRange(i)})`, [...tipRows(this.points.filter((p: any) => !p.series.options.custom?.stacked && !p.series.options.custom?.rost)), ...rost, ...bars]);
        },
      },
      series: styled(forecast, showing<any>([
        { type: "area", id: "surplus", name: "Surplus", yAxis: 1, color: lg("surplus"), fillOpacity: 0.45, data: pick(true, true) },
        { type: "area", linkedTo: "surplus", name: "Surplus (forecast)", yAxis: 1, color: lg("surplus"), fillOpacity: 0.18, dashStyle: "ShortDot", data: bridge(pick(true, false), gapAt != null && gapAt > 0 ? gapAt : gapAt != null ? 0 : null) },
        { type: "area", id: "deficit", name: "Deficit", yAxis: 1, color: lg("deficit"), fillOpacity: 0.45, data: pick(false, true) },
        { type: "area", linkedTo: "deficit", name: "Deficit (forecast)", yAxis: 1, color: lg("deficit"), fillOpacity: 0.18, dashStyle: "ShortDot", data: bridge(pick(false, false), gapAt != null && gapAt < 0 ? gapAt : gapAt != null ? 0 : null) },
        { type: "line", name: "Supply", yAxis: 1, color: lg("totalSupply"), lineWidth: 2, zIndex: 5, data: col("supply"), ...(now == null ? {} : { zoneAxis: "x", zones: [{ value: now + 0.5 }, { dashStyle: "ShortDot" }] }) },
        { type: "line", name: "Actual Demand", yAxis: 1, color: lg("actual"), lineWidth: 3, zIndex: 5, data: col("actual_demand") },
        { type: "line", name: "Forecast Demand", yAxis: 1, color: lg("actual"), lineWidth: 3, dashStyle: "Dash", zIndex: 5, data: bridge(col("forecasted_demand"), lastActual >= 0 ? blocks[lastActual].actual_demand : null) },
        // Rostering band on top of demand (Demand page style): the rostering amount, stacked on a
        // see-through base at demand. Listed first so Highcharts stacks it above the base.
        { type: "area", id: "rost", name: "Rostering", yAxis: 1, color: lg("rostering"), fillOpacity: 0.3, lineWidth: 1, zIndex: 4, stacking: "normal", stack: "rost", custom: { rost: true }, data: blocks.map((b) => b.rostering) },
        { type: "area", linkedTo: "rost", name: "Rostering base", yAxis: 1, color: lg("rostering"), fillOpacity: 0, lineWidth: 0, zIndex: 4, stacking: "normal", stack: "rost", enableMouseTracking: false, custom: { rost: true }, data: rostBase },
        // One stacked bar per block: buys up (DAM Buy from zero, RTM Buy on top), sells down (DAM Sell,
        // then RTM Sell below it); each piece is its own value, the bar their total.
        ...([["RTM Buy", lg("rtmBuy"), "rtm_buy", 1], ["DAM Buy", lg("damBuy"), "dam_buy", 1], ["RTM Sell", lg("rtmSell"), "rtm_sell", -1], ["DAM Sell", lg("damSell"), "dam_sell", -1]] as const)
          .map(([name, color, k, dir]) => ({ type: "column" as const, name, color, stack: "iex", custom: { stacked: true }, data: blocks.map((b) => (b[k] == null ? null : dir * b[k]!)) })),
      ], hidden)),
    };
  }, [data, height, block, now, avg, forecast, onPick, hidden, onChart]);
  return <Chart options={options} />;
}

/** Supply at the block by category and by technology, side by side, each with its total. */
function TechnologyDetail({ data, block }: { data: MarketOverview | null; block: number }) {
  const td = data?.demandSupply.data[0]?.technology_detail;
  if (!td) return <Empty />;
  const at = (v: Record<string, number | null>) => v[String(block)] ?? null;
  const cats = td.category.map((c) => ({ name: c.category, v: at(c.blocks) }));
  const techs = td.technology.map((t) => ({ name: t.technology, v: at(t.blocks) }));
  const sum = (r: { v: number | null }[]) => r.reduce((a, x) => a + (x.v ?? 0), 0);
  const List = ({ head, rows }: { head: string; rows: { name: string; v: number | null }[] }) => (
    <table className="w-full border-collapse self-start">
      <thead className="sticky top-0 bg-card"><tr className="border-b"><th className={TH}>{head}</th><th className={cn(TH, "text-right")}>MW</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.name} className={cn(i % 2 === 0 && ZEBRA)}>
            <td className={cn(TD, "font-medium")}>{r.name}</td>
            <td className={cn(TD, "num text-right font-semibold", (r.v ?? 0) < 0 && "text-destructive")}>{f2(r.v)}</td>
          </tr>
        ))}
        <tr className="border-t"><td className={cn(TD, "font-semibold")}>Total</td><td className={cn(TD, "num text-right font-bold text-primary")}>{f2(sum(rows))}</td></tr>
      </tbody>
    </table>
  );
  return (
    <div className="grid grid-cols-2 items-start gap-3">
      <List head="Category" rows={cats} />
      <List head="Technology" rows={techs} />
    </div>
  );
}

/* ── Market Watch ────────────────────────────────────────────────────────────────────────── */

function MarketWatchChart({ data, height, block, now, forecast = false, onPick, hidden, onChart }: ChartProps) {
  const options = useMemo((): ChartOptions => {
    const blocks = data.marketWatch.data[0]?.blocks ?? [];
    const col = (k: "dam_mcp" | "dam_mcv" | "rtm_mcp" | "rtm_mcv") => blocks.map((b) => b[k]);
    const base = baseOptions({
      height, block, onPick, onChart,
      yAxis: [
        { title: { text: "Volume (MW)" }, min: 0 },
        { title: { text: "Price (₹/MWh)" }, opposite: true, min: 0, gridLineWidth: 0 },
      ],
    });
    return {
      ...base,
      tooltip: { ...base.tooltip, formatter(this: any) { return supplyTooltipHtml(`Block ${this.points[0].point.index + 1} (${blockRange(this.points[0].point.index)})`, tipRows(this.points)); } },
      series: styled(forecast, showing<any>([
        // As in the reference: DAM MCV as a light area behind, RTM MCV as bars in front.
        { type: "area", name: "DAM MCV", color: lg("damMcv"), fillOpacity: 0.45, lineWidth: 1, data: col("dam_mcv") },
        { type: "column", name: "RTM MCV", color: lg("rtmMcv"), data: col("rtm_mcv") },
        { type: "line", name: "DAM MCP", yAxis: 1, color: lg("damMcp"), lineWidth: 2, zIndex: 5, data: col("dam_mcp") },
        { type: "line", name: "RTM MCP", yAxis: 1, color: lg("rtmMcp"), lineWidth: 2, dashStyle: "DashDot", zIndex: 5, data: col("rtm_mcp") },
      ], hidden)),
    };
  }, [data, height, block, now, forecast, onPick, hidden, onChart]);
  return <Chart options={options} />;
}

/** The block's DAM / RTM × Central / State: Buy, Sell, MCP, MCV. */
function MarketSnapshot({ data, block }: { data: MarketOverview | null; block: number }) {
  const s = data?.marketWatch.market_snapshot[0]?.blocks[block];
  if (!s) return <Empty />;
  const items: [string, keyof OvSide][] = [["Buy", "buy"], ["Sell", "sell"], ["MCP", "mcp"], ["MCV", "mcv"]];
  const cells: OvSide[] = [s.dam.central, s.dam.state, s.rtm.central, s.rtm.state];
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-b">
          <th className={TH} rowSpan={2}>Item</th>
          <th className={cn(TH, "text-center")} colSpan={2}>DAM</th>
          <th className={cn(TH, "border-l text-center")} colSpan={2}>RTM</th>
        </tr>
        <tr className="border-b">
          <th className={cn(TH, "text-right")}>Central</th><th className={cn(TH, "text-right")}>State</th>
          <th className={cn(TH, "border-l text-right")}>Central</th><th className={cn(TH, "text-right")}>State</th>
        </tr>
      </thead>
      <tbody>
        {items.map(([label, k], i) => (
          <tr key={k} className={cn(i % 2 === 0 && ZEBRA)}>
            <td className={cn(TD, "font-medium")}>{label}</td>
            {cells.map((c, j) => <td key={j} className={cn(TD, "num text-right font-semibold", j === 2 && "border-l")}>{f2(c[k])}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
