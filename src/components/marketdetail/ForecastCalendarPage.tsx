// Market Intelligence → Week / Month ahead → Price forecast band: the IEX price forecast laid out like
// Market Detail's week grid / month calendar — one chart per day for the chosen market, the actual values
// solid (up to the last block that has one) and the forecast dotted after them (Buy / Sell / MCP / MCV).
// Data: GET forecast-graph, data_id 102120 (week) / 102130 (month), the whole week / month in one request,
// saved in IndexedDB: the saved copy is shown when there is one; Sync re-calls the API and saves it if it changed.
// Opens on the current week / month; forward up to the next one (the API's limit), back freely.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { istNow } from "@/data/engine";
import { cachedJson } from "@/lib/idbCache";
import { SyncDbButton } from "@/components/SyncDbButton";
import { MonthNavigator } from "@/components/weeksupply/MonthNavigator";
import { WeekNavigator } from "@/components/weeksupply/WeekNavigator";
import { dayLong, dayTitle, getWeekRange, isIsoDate, isMonthParam, isoOf, monthDays, monthParam, monthStart, parseIso, todayIso } from "@/components/weeksupply/weekSupplyData";
import { fetchPriceForecastGraph, type PriceForecastGraph } from "@/data/priceForecastGraph";
import { MarketMonthBox, MarketWeekCard } from "./MarketCalendarCards";
import { MarketChartModal, type ModalChart } from "./MarketChartModal";
import { Toggle, ToggleGroup } from "./ExchangeToggles";
import { FORECAST_ONLY, blendPoints, hasValues, toActualPoints, toPoints } from "./forecastPoints";
import { MARKETS, averageBlocks, getCurrentBlock, type BlockPoint, type Market } from "./marketDetailData";

const EXCHANGE = "IEX" as const;
const NOTE = "Solid = actual · dotted = forecast · Buy / Sell / MCV · MW (left) · MCP · ₹/MWh (right)";

type DayCharts = { forecast: BlockPoint[]; actual: BlockPoint[]; stats: BlockPoint[] };
const EMPTY = toPoints(undefined);
const dayCharts = (forecast: BlockPoint[], actual: BlockPoint[]): DayCharts => ({ forecast, actual, stats: blendPoints(forecast, actual) });

export function ForecastCalendarPage({ kind }: { kind: "week" | "month" }) {
  const search = useSearch({ strict: false }) as { week?: string; month?: string };
  const navigate = useNavigate();

  // The shown week / month (in the URL like Market Detail's) and its navigator.
  const period = useMemo(() => {
    if (kind === "week") {
      const cur = getWeekRange(istNow()).monday;
      const max = new Date(cur); max.setDate(max.getDate() + 7);
      let mon = getWeekRange(isIsoDate(search.week) ? parseIso(search.week) : istNow()).monday;
      if (mon > max) mon = max;
      const dates = getWeekRange(mon).days;
      const shift = (dir: -1 | 1) => { const d = new Date(mon); d.setDate(d.getDate() + dir * 7); navigate({ to: ".", search: (p: Record<string, unknown>) => ({ ...p, week: isoOf(d) }), replace: true }); };
      return { dates, nav: <WeekNavigator monday={mon} canNext={mon < max} onShift={shift} /> };
    }
    const cur = monthStart(istNow());
    const max = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
    let first = isMonthParam(search.month) ? parseIso(search.month + "-01") : cur;
    if (first > max) first = max;
    const dates = monthDays(first);
    const shift = (dir: -1 | 1) => navigate({ to: ".", search: (p: Record<string, unknown>) => ({ ...p, month: monthParam(new Date(first.getFullYear(), first.getMonth() + dir, 1)) }), replace: true });
    return { dates, nav: <MonthNavigator first={first} canNext={first < max} onShift={shift} /> };
  }, [kind, search.week, search.month, navigate]);
  const fromIso = isoOf(period.dates[0]), toIso = isoOf(period.dates[period.dates.length - 1]);

  const [res, setRes] = useState<{ from: string; data: PriceForecastGraph } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // IndexedDB first (cachedJson); `sync` calls the API and saves the answer when it differs.
  const dataId = kind === "week" ? 102120 : 102130;
  const load = useCallback(
    (sync: boolean) => cachedJson(`forecast-graph:${dataId}:${EXCHANGE}:${fromIso}:${toIso}`, () => fetchPriceForecastGraph(fromIso, dataId, EXCHANGE, toIso), sync),
    [dataId, fromIso, toIso],
  );
  useEffect(() => {
    let alive = true;
    setError(null);
    load(false)
      .then(({ value }) => { if (alive) setRes({ from: fromIso, data: value }); })
      .catch((e: Error) => { if (alive) { setError(e.message); setRes({ from: fromIso, data: { iex_graph: [] } as unknown as PriceForecastGraph }); } });
    return () => { alive = false; };
  }, [load, fromIso]);
  const sync = useCallback(async () => {
    const { value, changed } = await load(true);
    setError(null);
    setRes({ from: fromIso, data: value });
    return changed;
  }, [load, fromIso]);
  const loading = res?.from !== fromIso;

  // Markets the API sent (DAM for week / month; RTM too when it sends it). DAM when it sent none.
  const markets = useMemo<Market[]>(() => {
    const sent = MARKETS.filter((m) => res?.data.iex_graph.some((g) => g.Market === m));
    return sent.length ? sent : ["DAM"];
  }, [res]);
  const [picked, setPicked] = useState<Market>("DAM");
  const market = markets.includes(picked) ? picked : markets[0];

  // Each date's forecast and actual for the chosen market.
  const byDate = useMemo(() => {
    const m = new Map<string, DayCharts>();
    if (loading) return m;
    const g = res?.data.iex_graph.find((x) => x.Market === market);
    for (const d of g?.dates ?? []) m.set(d.Date, dayCharts(toPoints(d.blocks), toActualPoints(d.blocks)));
    return m;
  }, [res, market, loading]);
  const chartsOf = (iso: string): DayCharts | null => (loading ? null : byDate.get(iso) ?? dayCharts(EMPTY, EMPTY));

  const today = todayIso();
  const nowBlock = getCurrentBlock();

  // Week: Mon Tue Wed / Thu Fri Remarks (Mon–Fri average) / Sat Sun Remarks (Sat–Sun average). The
  // remarks average each block over the group's days: forecast over the days with one, actual over the
  // days that have happened — both drawn all day.
  const cards = useMemo(() => {
    if (kind !== "week") return [];
    const week = period.dates.map((d) => {
      const iso = isoOf(d);
      return { key: iso, title: dayTitle(d), long: dayLong(d), iso, charts: chartsOf(iso), remark: false };
    });
    const remarks = (key: string, long: string, group: typeof week) => {
      if (loading) return { key, title: "Remarks", long, iso: key, charts: null, remark: true };
      const f = group.flatMap((g) => (g.charts && hasValues(g.charts.forecast) ? [g.charts.forecast] : []));
      const a = group.flatMap((g) => (g.charts && hasValues(g.charts.actual) ? [g.charts.actual] : []));
      return { key, title: "Remarks", long, iso: key, charts: dayCharts(f.length ? averageBlocks(f) : EMPTY, a.length ? averageBlocks(a) : EMPTY), remark: true };
    };
    return [...week.slice(0, 5), remarks("weekday", "Remarks · Mon–Fri", week.slice(0, 5)), ...week.slice(5), remarks("weekend", "Remarks · Sat–Sun", week.slice(5))];
  }, [kind, period, byDate, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Month: Mon–Sun calendar slots (a month that would need a 6th row wraps into row 1's empty cells).
  const slots = useMemo(() => {
    const first0 = (period.dates[0].getDay() + 6) % 7, n = period.dates.length;
    const total = first0 + n > 35 ? 35 : Math.ceil((first0 + n) / 7) * 7;
    const s: (number | null)[] = new Array(total).fill(null);
    for (let i = 0; i < n; i++) s[(first0 + i) % total] = i;
    return s;
  }, [period]);

  // Pop-up: steps through the days (and the week's remarks) in order.
  const modalItems = useMemo(() => {
    const items = kind === "week"
      ? cards.map((c) => ({ key: c.key, long: c.long, iso: c.iso, charts: c.charts, overlay: c.remark }))
      : period.dates.map((d) => { const iso = isoOf(d); return { key: iso, long: dayLong(d), iso, charts: chartsOf(iso), overlay: false }; });
    return items.filter((c) => c.charts && (hasValues(c.charts.forecast) || hasValues(c.charts.actual)));
  }, [kind, cards, period, byDate, loading]); // eslint-disable-line react-hooks/exhaustive-deps
  const modalCharts = useMemo<ModalChart[]>(() => modalItems.map((c) => ({
    market, exchange: EXCHANGE, data: c.charts!.forecast, actual: c.charts!.actual, stats: c.charts!.stats, only: FORECAST_ONLY, overlay: c.overlay,
    title: `${c.long} · ${EXCHANGE} ${market}`, currentBlock: c.iso === today ? nowBlock : null, note: NOTE,
  })), [modalItems, market, today, nowBlock]);
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  useEffect(() => { setOpenIdx(null); }, [fromIso, market]);
  const open = (key: string) => { const i = modalItems.findIndex((c) => c.key === key); if (i >= 0) setOpenIdx(i); };

  // Fills the window below its top edge; week: 3 rows share the grid (3 columns on wide screens);
  // month: the calendar rows share the space left.
  const rootRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(240);
  const [areaH, setAreaH] = useState(0);
  useLayoutEffect(() => {
    const measure = () => { if (rootRef.current) setTop(rootRef.current.getBoundingClientRect().top + window.scrollY); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setAreaH(e.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const threeCols = typeof window !== "undefined" && window.matchMedia("(min-width: 1280px)").matches;
  const cardH = kind === "week" && threeCols && areaH ? Math.max(190, Math.floor((areaH - 16) / 3)) : undefined;
  const rows = slots.length / 7;
  const chartH = kind === "month" && areaH ? Math.max(48, Math.floor((areaH - 20 - rows * 4) / rows) - 25) : undefined;

  return (
    <div
      ref={rootRef}
      // Full window: negative margins take back most of the page padding (as the Intra-day / Day-ahead
      // forecast); the bottom one cancels the page's bottom padding so nothing scrolls.
      className="-mx-2 -mt-4 flex min-h-[520px] flex-col rounded-[10px] border bg-card p-2 lg:-mx-6"
      style={{ height: `calc(100vh - ${top}px - 8px)`, marginBottom: -72 }}
    >
      <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-4">
          <ToggleGroup label="Market" options={markets} value={market} onChange={setPicked} />
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Exchange</span>
            <Toggle on label={EXCHANGE} onClick={() => {}} locked />
          </div>
          <span className="text-[11px] text-muted-foreground">Solid = actual · dotted = forecast</span>
        </div>
        <div className="flex items-center gap-2">
          {period.nav}
          <SyncDbButton onSync={sync} />
        </div>
      </div>
      {error && <p className="mb-2 shrink-0 text-[12px] text-destructive">Forecast unreachable ({error})</p>}
      {kind === "week" ? (
        <div ref={areaRef} className="grid min-h-0 flex-1 content-start gap-2 overflow-auto md:grid-cols-2 xl:grid-cols-3 xl:grid-rows-3 xl:overflow-hidden">
          {cards.map((c) => (
            <MarketWeekCard
              key={c.key + market}
              title={c.title}
              exchange={EXCHANGE}
              data={c.charts?.forecast ?? null}
              actual={c.charts?.actual}
              stats={c.charts?.stats}
              only={FORECAST_ONLY}
              overlay={c.remark}
              isToday={c.iso === today}
              currentBlock={c.iso === today ? nowBlock : null}
              isLoading={loading}
              height={cardH}
              onOpen={() => open(c.key)}
            />
          ))}
        </div>
      ) : (
        <div className="dc-root min-h-0 flex-1">
          <div ref={areaRef} className="dc-cal-scroll min-h-0 flex-1 overflow-hidden">
            <div className="dc-cal">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => <div key={w} className="dc-dow">{w}</div>)}
              {slots.map((i, k) => {
                if (i == null) return <div key={"e" + k} className="dc-cell empty" />;
                const d = period.dates[i], iso = isoOf(d), c = chartsOf(iso);
                return (
                  <MarketMonthBox
                    key={iso + market}
                    dayNum={d.getDate()}
                    exchange={EXCHANGE}
                    data={c?.forecast ?? null}
                    actual={c?.actual}
                    stats={c?.stats}
                    only={FORECAST_ONLY}
                    isToday={iso === today}
                    currentBlock={iso === today ? nowBlock : null}
                    isLoading={loading}
                    chartH={chartH}
                    onOpen={() => open(iso)}
                  />
                );
              })}
            </div>
          </div>
          <p className="shrink-0 text-[11px] text-muted-foreground">
            Pk = highest MCP of the day · chip = cleared energy (MCV, MU), actual where there is one, else forecast · click a day to open it full size.
          </p>
        </div>
      )}
      {openIdx !== null && modalCharts[openIdx] && (
        <MarketChartModal charts={modalCharts} index={openIdx} onIndex={setOpenIdx} onClose={() => setOpenIdx(null)} pointWidth={6} currentBlock={null} />
      )}
    </div>
  );
}
