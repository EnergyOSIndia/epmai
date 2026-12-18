// Details → Intra-day → Demand → Overview: the management snapshot for one day, three rows of chart +
// block table — Weather (chart for one location, a card per location), Demand Supply (gap bars, supply,
// demand, IEX trades; supply by category and by technology) and Market Watch IEX (DAM / RTM MCV and
// MCP; the block's market snapshot).
// Data: overview-Market-supply-routes/{weather, demand-supply, market-watch} (data_id 102100), saved in
// IndexedDB; Sync re-calls the APIs. Clicking a chart picks its block for the tables.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ChartOptions } from "@highcharts/react";
import { Chart } from "@/components/chart/HChart";
import { SyncDbButton } from "@/components/SyncDbButton";
import { BlockSelect, DayNavigator } from "@/components/weeksupply/DayControls";
import { InteractiveLegend, type LegendItem } from "@/components/dayahead/InteractiveLegend";
import { supplyTooltipHtml, type TipRow } from "@/components/weeksupply/SupplyTooltip";
import { blockRange, currentBlock, isoOf, parseIso, todayIso } from "@/components/weeksupply/weekSupplyData";
import { cachedJson } from "@/lib/idbCache";
import { cn } from "@/lib/utils";
import { Cloud, CloudSun, Sun } from "lucide-react";
import { toWeatherDay, weatherSummary, type Weather, type WeatherDay } from "@/lib/dayahead";
import type { WeatherBlocks } from "@/store/features/demandTypes";
import { colorOf, lg } from "@/theme/legendColors";
import { useLegendColors } from "@/theme/LegendColorsProvider";
import { fetchMarketOverview, placeOf, type MarketOverview, type OvSide, type OvWeatherReading } from "@/data/marketOverview";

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

export function IntradayOverviewPage() {
  const today = todayIso();
  const [date, setDate] = useState(today);
  const isToday = date === today;
  const [block, setBlock] = useState(() => currentBlock());
  const now = isToday ? currentBlock() : null;
  const minDay = useMemo(() => { const d = parseIso(today); d.setDate(d.getDate() - 1); return isoOf(d); }, [today]);
  const maxDay = useMemo(() => { const d = parseIso(today); d.setDate(d.getDate() + 1); return isoOf(d); }, [today]);

  const [res, setRes] = useState<{ date: string; data: MarketOverview | null; error: string | null } | null>(null);
  const load = useCallback((sync: boolean) => cachedJson(`market-overview:102100:${date}`, () => fetchMarketOverview(date), sync), [date]);
  useEffect(() => {
    let alive = true;
    load(false).then(
      ({ value }) => { if (alive) setRes({ date, data: value, error: null }); },
      (e: Error) => { if (alive) setRes({ date, data: null, error: e.message }); },
    );
    return () => { alive = false; };
  }, [load, date]);
  // Today's saved copy goes stale as the day goes on: re-check the APIs once when it opens.
  const synced = useRef<string | null>(null);
  useEffect(() => {
    if (!isToday || res?.date !== date || synced.current === date) return;
    synced.current = date;
    load(true).then(({ value, changed }) => { if (changed) setRes({ date, data: value, error: null }); }, () => { /* keep the saved copy */ });
  }, [isToday, res, date, load]);
  const sync = useCallback(async () => {
    const { value, changed } = await load(true);
    setRes({ date, data: value, error: null });
    return changed;
  }, [load, date]);
  const loading = res?.date !== date;
  const data = loading ? null : res?.data ?? null;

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
  // Actual demand per hour (average of the hour's blocks that have one), up to now.
  // Forecast demand per hour (the API's forecast, for the blocks after the actual ends), drawn dotted.
  const [actualHourly, forecastHourly] = useMemo(() => {
    const ds = data?.demandSupply.data[0]?.blocks ?? [];
    const hourly = (k: "actual_demand" | "forecasted_demand") => Array.from({ length: 24 }, (_, h) => {
      const v = ds.slice(h * 4, h * 4 + 4).map((b) => b[k]).filter((x): x is number => x != null);
      return v.length ? r2(v.reduce((a, x) => a + x, 0) / v.length) : null;
    });
    return [hourly("actual_demand"), hourly("forecasted_demand")];
  }, [data]);

  return (
    // The whole window width, like Market Intelligence's Market Detail.
    <div className="-mx-2 -mt-4 space-y-2 rounded-[10px] border bg-card p-2 lg:-mx-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DayNavigator date={date} onChange={(d) => setDate(d < minDay ? minDay : d > maxDay ? maxDay : d)} canNext={date < maxDay} canPrev={date > minDay} />
        <div className="flex items-center gap-2">
          <BlockSelect block={block} onChange={setBlock} />
          <SyncDbButton onSync={sync} />
        </div>
      </div>
      {res?.error && !loading && <p className="text-[12px] text-destructive">{res.error}</p>}

      <Row
        chart={
          // The Demand page's weather card (hourly icons, wind bars, summary) in Highcharts, with demand.
          <WeatherPanel weather={weather} date={date} location={location} locations={locations} onLocation={setLoc}
            actual={actualHourly} forecast={forecastHourly} onPick={setBlock} />
        }
        table={
          <TableCard title={`Weather Forecast Details (${blockRange(block)})`}>
            {loading ? <Empty text="Loading…" /> : !locations.length ? <Empty /> : (
              <div className="grid grid-cols-2 gap-2">
                {locations.map((l) => <WeatherTile key={l} name={placeOf(l)} w={wBlocks[block]?.weather[l] ?? null} active={l === location} onClick={() => setLoc(l)} />)}
              </div>
            )}
          </TableCard>
        }
      />

      <Row
        chart={
          <ChartCard title="Demand Supply" note="faded area = forecast gap" legend={DS_LEGEND}>
            {(h, hidden, onChart) => loading ? <Skeleton /> : !data?.demandSupply.data[0] ? <Empty /> : <DemandSupplyChart data={data} height={h} block={block} now={now} onPick={setBlock} hidden={hidden} onChart={onChart} />}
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
            {(h, hidden, onChart) => loading ? <Skeleton /> : !data?.marketWatch.data[0] ? <Empty /> : <MarketWatchChart data={data} height={h} block={block} now={now} onPick={setBlock} hidden={hidden} onChart={onChart} />}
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

type ChartProps = { data: MarketOverview; height: number; block: number; now: number | null; onPick: (b: number) => void; hidden: Set<string>; onChart: (c: any) => void };

const DS_LEGEND: LegendItem[] = [
  { key: "Surplus", label: "Surplus", color: lg("surplus"), mark: "area" },
  { key: "Deficit", label: "Deficit", color: lg("deficit"), mark: "area" },
  { key: "Supply", label: "Supply", color: lg("totalSupply"), mark: "line" },
  { key: "Actual Demand", label: "Actual Demand", color: lg("actual"), mark: "line" },
  { key: "Forecast Demand", label: "Forecast Demand", color: lg("actual"), dashed: true, mark: "line" },
  { key: "Rostering", label: "Rostering", color: lg("rostering"), dashed: true, mark: "line" },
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
  { key: "Wind", label: "Wind", color: lg("wind"), mark: "bar" },
  { key: "Dew Point", label: "Dew Point", color: lg("dewPoint"), mark: "line", dashed: true },
  { key: "Actual Demand", label: "Actual Demand", color: lg("actual"), mark: "line" },
  { key: "Forecast Demand", label: "Forecast Demand", color: lg("actual"), mark: "line", dashed: true },
];

/** The weather card of the Demand page — summary row, hourly icons on top, wind bars with speed and
 *  gust arrow under them, temperature / feels-like / humidity / dew point — drawn with Highcharts,
 *  plus the day's actual demand and, after it, the forecast demand (dotted) on their own MW axis. */
function WeatherPanel({ weather, date, location, locations, onLocation, actual, forecast, onPick }: {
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
    <ChartCard title={`${location ? placeOf(location) : ""} Weather`.trim()} head={head} legend={WX_LEGEND}
      action={locations.length > 0 && (
        <select aria-label="Weather location" value={location ?? ""} onChange={(e) => onLocation(e.target.value)}
          className="h-7 rounded-md border bg-card px-2 text-[12px] font-medium">
          {locations.map((l) => <option key={l} value={l}>{placeOf(l)}</option>)}
        </select>
      )}>
      {(h, hidden, onChart) => weather.loading ? <Skeleton /> : !day ? <Empty text="No weather data for this date." />
        : <WeatherChart day={day} date={date} height={h} hidden={hidden} onChart={onChart} actual={actual} forecast={forecast} onPick={onPick} />}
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

function WeatherChart({ day, date, height, hidden, onChart, actual, forecast, onPick }: {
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
    // Everything but demand on the left axis (°C, km/h and humidity %): 0 up to the next 10 above the
    // highest value shown; demand alone on the right.
    const leftVals = hrs.flatMap((x) => [
      ...(hidden.has("Temperature") ? [] : [x.temp]), ...(hidden.has("Temperature Feels Like") ? [] : [x.feels]),
      ...(hidden.has("Wind") ? [] : [x.wind]), ...(hidden.has("Humidity") ? [] : [x.hum]), ...(hidden.has("Dew Point") ? [] : [x.dew]),
    ]);
    const lMax = Math.max(10, Math.ceil(Math.max(0, ...leftVals) / 10) * 10);
    const hasActual = actual.some((v) => v != null), hasForecast = forecast.some((v) => v != null);
    // The dotted forecast starts at the last actual hour, so the two lines join.
    const last = actual.reduce<number>((m, v, i) => (v != null ? i : m), -1);
    const fc = forecast.map((v, i) => (i === last && hasForecast ? (actual[i] == null ? null : { y: actual[i]!, custom: { bridge: true } }) : i > last ? v : null));
    const firstBlock = (i: number) => i * 4 + 1;
    const gustTurn = (x: { wind: number; gust: number }) => Math.round(Math.min(180, Math.max(0, (x.gust / (x.wind || 1) - 1) * 180)));
    const kfmt = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v));
    return {
      chart: {
        animation: false, height, spacing: [4, 4, 4, 2], backgroundColor: "transparent", style: { fontFamily: "inherit" }, alignTicks: false,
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
              return `<div style="text-align:center;line-height:1.25;font-size:9.5px;color:#64748b">${Math.round(x.wind)} <span style="display:inline-block;transform:rotate(${gustTurn(x)}deg)">↑</span><br/>${firstBlock(this.pos)}</div>`;
            },
          },
          plotBands: nowH == null ? [] : [{ from: nowH - 0.5, to: hrs.length - 0.5, color: aheadFill, zIndex: 0 }],
          crosshair: { color: GRID },
        },
        {
          // Moon at night, sun by day, cloud when cloudy — one per hour above the plot.
          linkedTo: 0, opposite: true, tickLength: 0, lineWidth: 0,
          labels: {
            useHTML: true, autoRotation: [0], step: 1,
            formatter(this: any) {
              const x = hrs[this.pos];
              if (!x) return "";
              const [ch, c] = x.cloud >= 70 ? ["☁", "#94a3b8"] : x.day ? ["☀", "#f59e0b"] : ["☾", "#f59e0b"];
              return `<span style="font-size:13px;color:${c}">${ch}</span>`;
            },
          },
        },
      ],
      yAxis: [
        { min: 0, max: lMax, tickInterval: lMax > 60 ? 20 : 10, title: { text: "°C · km/h · %", style: AXIS }, labels: { style: AXIS }, gridLineColor: GRID, gridLineDashStyle: "Dash" },
        { opposite: true, title: { text: "Demand (MW)", style: AXIS }, labels: { style: AXIS, formatter(this: any) { return kfmt(this.value); } }, gridLineWidth: 0, visible: hasActual || hasForecast },
      ],
      tooltip: {
        shared: true, useHTML: true, outside: true, hideDelay: 0, animation: false, backgroundColor: "#ffffff", borderColor: GRID, borderRadius: 6, padding: 8,
        formatter(this: any) {
          const i = this.points[0].point.index, x = hrs[i], hh = x.t.slice(0, 2);
          const rows: TipRow[] = ([
            ["Wind", "Wind", lg("wind"), x.wind], ["Wind", "Wind Gust", lg("windGust"), x.gust], ["Humidity", "Humidity", lg("humidity"), x.hum],
            ["Temperature", "Temperature", lg("temperature"), x.temp], ["Temperature Feels Like", "Temperature Feels Like", lg("feelsLike"), x.feels],
            ["Dew Point", "Dew Point", lg("dewPoint"), x.dew],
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
        column: { borderWidth: 0, borderRadius: 6, maxPointWidth: 18, pointPadding: 0.1, groupPadding: 0.1 },
      },
      series: showing<any>([
        { type: "column", name: "Wind", color: lg("wind"), opacity: 0.85, data: hrs.map((x) => x.wind) },
        { type: "spline", name: "Temperature", color: lg("temperature"), lineWidth: 2, zIndex: 4, data: hrs.map((x) => x.temp) },
        { type: "spline", name: "Temperature Feels Like", color: lg("feelsLike"), lineWidth: 2, zIndex: 4, data: hrs.map((x) => x.feels) },
        { type: "spline", name: "Humidity", color: lg("humidity"), lineWidth: 1.5, dashStyle: "Dash", zIndex: 4, data: hrs.map((x) => x.hum) },
        { type: "spline", name: "Dew Point", color: lg("dewPoint"), lineWidth: 1.5, dashStyle: "Dash", zIndex: 4, data: hrs.map((x) => x.dew) },
        ...(hasActual ? [{ type: "line" as const, name: "Actual Demand", yAxis: 1, color: lg("actual"), lineWidth: 2, zIndex: 5, data: actual }] : []),
        ...(hasForecast ? [{ type: "line" as const, name: "Forecast Demand", yAxis: 1, color: lg("actual"), lineWidth: 2, dashStyle: "ShortDot" as const, zIndex: 5, data: fc }] : []),
      ], hidden),
    };
  }, [day, date, height, hidden, onChart, actual, forecast, onPick, aheadFill]);
  return <Chart options={options} />;
}

function WeatherTile({ name, w, active, onClick }: { name: string; w: OvWeatherReading | null; active: boolean; onClick: () => void }) {
  const rows: [string, string][] = [
    ["Feels like", w?.temperatureFeelsLike == null ? "—" : `${r2(w.temperatureFeelsLike)}°`],
    ["Humidity", w?.relativeHumidity == null ? "—" : `${Math.round(w.relativeHumidity)}%`],
    ["Wind", w?.windSpeed == null ? "—" : `${r2(w.windSpeed)} km/h`],
    ["Gust", w?.windGust == null ? "—" : `${r2(w.windGust)} km/h`],
    ["Cloud", w?.cloudCover == null ? "—" : `${Math.round(w.cloudCover)}%`],
    ["Dew point", w?.temperatureDewPoint == null ? "—" : `${r2(w.temperatureDewPoint)}°`],
  ];
  return (
    <button type="button" onClick={onClick}
      className={cn("rounded-lg border p-2 text-left transition-colors hover:border-primary", active && "border-primary bg-primary/5")}>
      <div className="text-[12px] font-bold">{name}</div>
      <div className="num text-[17px] font-bold leading-tight">{w?.temperature == null ? "—" : `${r2(w.temperature)}°`}</div>
      <dl className="mt-1 space-y-0.5 text-[11px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2"><dt className="text-muted-foreground">{k}</dt><dd className="num">{v}</dd></div>
        ))}
      </dl>
    </button>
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

/** Two stacked column series that draw RTM and DAM on one bar without adding them: the lower piece is
 *  the smaller value (in its own colour), the upper piece the larger minus the smaller (in the larger
 *  one's colour), so the bar ends at the larger value. `dir` −1 draws below zero (sells). */
function overlapBars(rtm: (number | null)[], dam: (number | null)[], rtmColor: string, damColor: string, dir: 1 | -1) {
  type Piece = { y: number; color: string; custom: { key: string } };
  const low: (Piece | null)[] = [], high: (Piece | null)[] = [];
  const side = dir > 0 ? "Buy" : "Sell";
  rtm.forEach((r, i) => {
    const d = dam[i];
    if (r == null && d == null) { low.push(null); high.push(null); return; }
    const a = r ?? 0, b = d ?? 0;
    const [small, smallColor, smallKey, big, bigColor, bigKey] = a <= b
      ? [a, rtmColor, `RTM ${side}`, b, damColor, `DAM ${side}`] : [b, damColor, `DAM ${side}`, a, rtmColor, `RTM ${side}`];
    low.push(small ? { y: dir * small, color: smallColor, custom: { key: smallKey } } : null);
    high.push(big - small ? { y: dir * (big - small), color: bigColor, custom: { key: bigKey } } : null);
  });
  const common = { type: "column" as const, stack: "iex", custom: { bar: true }, showInLegend: false, enableMouseTracking: true };
  // Highcharts stacks the first series furthest from zero, so the larger piece goes first.
  return [
    { ...common, name: dir > 0 ? "Buy (larger)" : "Sell (larger)", data: high },
    { ...common, name: dir > 0 ? "Buy (smaller)" : "Sell (smaller)", data: low },
  ];
}

/* ── Demand Supply ───────────────────────────────────────────────────────────────────────── */

function DemandSupplyChart({ data, height, block, now, onPick, hidden, onChart }: ChartProps) {
  const options = useMemo((): ChartOptions => {
    const blocks = data.demandSupply.data[0]?.blocks ?? [];
    // Gap: the API's surplus / deficit where there is an actual; supply − forecast after that (faded).
    const gap = blocks.map((b) => {
      if (b.actual_demand != null) return { v: b.surplus ? b.surplus : b.deficit ?? null, actual: true };
      if (b.supply != null && b.forecasted_demand != null) return { v: r2(b.supply - b.forecasted_demand), actual: false };
      return { v: null, actual: false };
    });
    const pick = (pos: boolean, actual: boolean) => gap.map((g) => (g.v != null && g.actual === actual && (pos ? g.v > 0 : g.v < 0) ? g.v : null));
    // The forecast (dotted) series start at the last actual block, so solid and dotted join with no gap.
    const lastActual = blocks.reduce((m, b, i) => (b.actual_demand != null ? i : m), -1);
    const bridge = (vals: (number | null)[], at: number | null): (number | null | { y: number; custom: { bridge: true } })[] =>
      lastActual >= 0 && at != null && vals[lastActual] == null ? vals.map((v, i) => (i === lastActual ? { y: at, custom: { bridge: true } } : v)) : vals;
    const gapAt = lastActual >= 0 ? gap[lastActual].v : null;
    const col = (k: "rtm_buy" | "rtm_sell" | "dam_buy" | "dam_sell" | "supply" | "actual_demand" | "forecasted_demand" | "rostering") => blocks.map((b) => b[k]);
    // Each axis fits what is shown on it (hiding a series re-fits it), and both share one zero line.
    const on = (n: string) => !hidden.has(n);
    const nums = (a: (number | null)[]) => a.filter((v): v is number => v != null);
    // RTM and DAM bars stand side by side (not on top of each other), so each reaches its own value.
    const buys = blocks.map((b) => Math.max(on("RTM Buy") ? b.rtm_buy ?? 0 : 0, on("DAM Buy") ? b.dam_buy ?? 0 : 0));
    const sells = blocks.map((b) => -Math.max(on("RTM Sell") ? b.rtm_sell ?? 0 : 0, on("DAM Sell") ? b.dam_sell ?? 0 : 0));
    const lineVals = (names: readonly ("Supply" | "Actual Demand" | "Forecast Demand" | "Rostering")[]) => names
      .filter(on).flatMap((n) => nums(col(({ Supply: "supply", "Actual Demand": "actual_demand", "Forecast Demand": "forecasted_demand", Rostering: "rostering" } as const)[n])));
    // Supply and Demand (actual, and its forecast continuation) read on the right axis with the gap.
    const rightLines = lineVals(["Supply", "Actual Demand", "Forecast Demand"]), leftLines = lineVals(["Rostering"]);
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
      // RTM and DAM overlapped on one bar) and the Supply / Demand / Rostering lines on the left; one shared zero line.
      // After "Now" the lines go dashed.
      plotOptions: { ...base.plotOptions, area: { lineWidth: 1.5, threshold: 0 }, column: { ...base.plotOptions!.column, stacking: "normal", groupPadding: 0.1, pointPadding: 0 } },
      tooltip: {
        ...base.tooltip,
        formatter(this: any) {
          const i = this.points[0].point.index, b = blocks[i];
          const bars: TipRow[] = ([["RTM Buy", lg("rtmBuy"), b.rtm_buy], ["RTM Sell", lg("rtmSell"), b.rtm_sell], ["DAM Buy", lg("damBuy"), b.dam_buy], ["DAM Sell", lg("damSell"), b.dam_sell]] as const)
            .filter(([n, , v]) => on(n) && v != null).map(([name, color, value]) => ({ name, color, value: value! }));
          return supplyTooltipHtml(`Block ${i + 1} (${blockRange(i)})`, [...tipRows(this.points.filter((p: any) => !p.series.options.custom?.bar)), ...bars]);
        },
      },
      series: showing<any>([
        { type: "area", id: "surplus", name: "Surplus", yAxis: 1, color: lg("surplus"), fillOpacity: 0.45, data: pick(true, true) },
        { type: "area", linkedTo: "surplus", name: "Surplus (forecast)", yAxis: 1, color: lg("surplus"), fillOpacity: 0.18, dashStyle: "ShortDot", data: bridge(pick(true, false), gapAt != null && gapAt > 0 ? gapAt : gapAt != null ? 0 : null) },
        { type: "area", id: "deficit", name: "Deficit", yAxis: 1, color: lg("deficit"), fillOpacity: 0.45, data: pick(false, true) },
        { type: "area", linkedTo: "deficit", name: "Deficit (forecast)", yAxis: 1, color: lg("deficit"), fillOpacity: 0.18, dashStyle: "ShortDot", data: bridge(pick(false, false), gapAt != null && gapAt < 0 ? gapAt : gapAt != null ? 0 : null) },
        { type: "line", name: "Supply", yAxis: 1, color: lg("totalSupply"), lineWidth: 2, zIndex: 5, data: col("supply"), ...(now == null ? {} : { zoneAxis: "x", zones: [{ value: now + 0.5 }, { dashStyle: "ShortDot" }] }) },
        { type: "line", name: "Actual Demand", yAxis: 1, color: lg("actual"), lineWidth: 2, zIndex: 5, data: col("actual_demand") },
        { type: "line", name: "Forecast Demand", yAxis: 1, color: lg("actual"), lineWidth: 2, dashStyle: "Dash", zIndex: 5, data: bridge(col("forecasted_demand"), lastActual >= 0 ? blocks[lastActual].actual_demand : null) },
        { type: "line", name: "Rostering", color: lg("rostering"), lineWidth: 1.5, dashStyle: "Dash", zIndex: 5, data: col("rostering") },
        // One bar per block: buys up, sells down. RTM and DAM overlap rather than add up — the smaller of
        // the two from zero in its colour, the rest of the larger one above it in the other colour
        // (e.g. DAM Buy 10, RTM Buy 6: RTM colour to 6, DAM colour from 6 to 10).
        ...overlapBars(blocks.map((b) => (on("RTM Buy") ? b.rtm_buy : null)), blocks.map((b) => (on("DAM Buy") ? b.dam_buy : null)), lg("rtmBuy"), lg("damBuy"), 1),
        ...overlapBars(blocks.map((b) => (on("RTM Sell") ? b.rtm_sell : null)), blocks.map((b) => (on("DAM Sell") ? b.dam_sell : null)), lg("rtmSell"), lg("damSell"), -1),
      ], hidden),
    };
  }, [data, height, block, now, onPick, hidden, onChart]);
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

function MarketWatchChart({ data, height, block, now, onPick, hidden, onChart }: ChartProps) {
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
      series: showing<any>([
        // As in the reference: DAM MCV as a light area behind, RTM MCV as bars in front.
        { type: "area", name: "DAM MCV", color: lg("damMcv"), fillOpacity: 0.45, lineWidth: 1, data: col("dam_mcv") },
        { type: "column", name: "RTM MCV", color: lg("rtmMcv"), data: col("rtm_mcv") },
        { type: "line", name: "DAM MCP", yAxis: 1, color: lg("damMcp"), lineWidth: 2, zIndex: 5, data: col("dam_mcp") },
        { type: "line", name: "RTM MCP", yAxis: 1, color: lg("rtmMcp"), lineWidth: 2, dashStyle: "DashDot", zIndex: 5, data: col("rtm_mcp") },
      ], hidden),
    };
  }, [data, height, block, now, onPick, hidden, onChart]);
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
