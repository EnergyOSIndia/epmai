// Market Intelligence → Intra-day / Day-ahead → Price forecast band: the IEX market forecast, laid out exactly like
// Market Detail (same toolbar, date / block controls, market rows, Highcharts charts, tooltip, legend and
// table cards) — one exchange (IEX, the only one with forecasts) and the forecast series only:
// Buy / Sell bars, MCP and MCV. The table cards show Forecast / Actual / MAPE for the chosen block
// (Block) or the day so far (Average).
// Data: GET /price-forecast-graph (exchange IEX) — one request for all markets. Intra-day: data_id 102100,
// today (RTM up to the current block). Day-ahead: data_id 102110, opens on tomorrow, up to today + 7 days;
// it has no RTM (DAM / GDAM / HPDAM only).
// Anything the API has no value for shows "-".
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { HeaderControls } from "./HeaderControls";
import { CARD, LABEL_W, MarketRow } from "./MarketRow";
import { Toggle } from "./ExchangeToggles";
import { BLOCKS, MARKETS, MIN_ROW_H, getCurrentBlock, getTodayDate, type BlockPoint, type Exchange, type Market, type MarketDetailData } from "./marketDetailData";
import { isoOf, parseIso } from "@/components/weeksupply/weekSupplyData";
import { fetchPriceForecastGraph, type PfBlock, type PriceForecastGraph } from "@/data/priceForecastGraph";

const EXCHANGE: Exchange = "IEX";
/** The forecast's series (by the chart's series names). */
const ONLY = ["Buy", "Sell", "MCP", "MCV"] as const;
// Chart takes 2/3 and the table 1/3 of the space left after the market label and the two 8px gaps.
const TABLE_W = `calc((100% - ${LABEL_W + 16}px) / 3)`;
const NA = "-";

/** Table rows: the API's purchase bid (pb) = Buy, sell bid (sb) = Sell, MCV, MCP. */
const ROWS = [
  { key: "pb", avg: "Average PB", label: "Buy (MW)" },
  { key: "sb", avg: "Average SB", label: "Sell (MW)" },
  { key: "mcv", avg: "Average MCV", label: "MCV (MW)" },
  { key: "mcp", avg: "Average MCP", label: "MCP (₹/MWh)" },
] as const;

const fmt = (v: number | null | undefined) => (v == null ? NA : v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtPct = (v: number | null | undefined) => (v == null ? NA : `${v.toFixed(2)}%`);

/** The API's blocks as Market Detail's 96 block points (forecast values; no ACP / ACV). */
function toPoints(blocks: PfBlock[] | undefined): BlockPoint[] {
  const by = new Map((blocks ?? []).map((b) => [b.Block, b]));
  return Array.from({ length: BLOCKS }, (_, i) => {
    const b = by.get(i + 1);
    return { block: i + 1, buyMW: b?.pb ?? null, sellMW: b?.sb ?? null, mcvMW: b?.mcv ?? null, acvMW: null, mcpPrice: b?.mcp ?? null, acpPrice: null };
  });
}

/** One market's Forecast / Actual / MAPE card (same card and table style as Market Detail's). */
function ForecastTable({ market, values }: { market: Market; values: Record<string, { f: number | null; a: number | null; m: number | null }> | null }) {
  return (
    <div className={CARD + " flex shrink-0 flex-col px-2.5 py-2"} style={{ width: TABLE_W }}>
      <div className="mb-1 text-center text-[11px] font-bold tracking-[0.15em] text-muted-foreground">{market}</div>
      <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
        <table className="h-full w-full table-fixed border-collapse text-[10px]">
          <colgroup><col style={{ width: "34%" }} /><col /><col /><col /></colgroup>
          <thead>
            <tr className="border-b border-border bg-muted/50 text-muted-foreground">
              <th className="px-2 py-1" />
              <th className="px-2 py-1.5 text-right font-semibold">Forecast</th>
              <th className="px-2 py-1.5 text-right font-semibold">Actual</th>
              <th className="px-2 py-1.5 text-right font-bold text-foreground">MAPE</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => {
              const v = values?.[r.key];
              return (
                <tr key={r.key} className="border-b border-border last:border-0 hover:bg-accent">
                  <td className="truncate whitespace-nowrap px-2 font-medium text-muted-foreground">{r.label}</td>
                  <td className="px-2 text-right tabular-nums text-foreground">{fmt(v?.f)}</td>
                  <td className="px-2 text-right tabular-nums text-foreground">{fmt(v?.a)}</td>
                  <td className="px-2 text-right font-bold tabular-nums text-foreground">{fmtPct(v?.m)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Today + `n` days (YYYY-MM-DD). */
const plusDays = (n: number) => { const d = parseIso(getTodayDate()); d.setDate(d.getDate() + n); return isoOf(d); };

export function MarketForecastPanel({ tf = "id" }: { tf?: "id" | "da" }) {
  const dayAhead = tf === "da";
  const dataId = dayAhead ? 102110 : 102100;
  const [date, setDate] = useState(() => (dayAhead ? plusDays(1) : getTodayDate()));
  const [block, setBlock] = useState(getCurrentBlock);
  const [table, setTable] = useState(true);
  const [mode, setMode] = useState<"block" | "average">("block");

  // The latest answer stays on screen while the next date loads (as on Market Detail).
  const [res, setRes] = useState<{ date: string; data: PriceForecastGraph } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let alive = true;
    setLoading(true); setError(null);
    fetchPriceForecastGraph(date, dataId, EXCHANGE)
      .then((d) => { if (alive) setRes({ date, data: d }); })
      .catch((e: Error) => { if (alive) { setError(e.message); setRes(null); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [date, dataId]);

  const days = useMemo(() => {
    const m = new Map<Market, PriceForecastGraph["iex_graph"][number]["dates"][number] | undefined>();
    for (const g of res?.data.iex_graph ?? []) m.set(g.Market as Market, g.dates?.[0]);
    return m;
  }, [res]);
  // Market Detail's data shape, IEX only (the other exchanges stay empty and aren't shown).
  const detail = useMemo<MarketDetailData | null>(() => {
    if (!res) return null;
    const empty = () => toPoints(undefined);
    return Object.fromEntries(MARKETS.map((m) => [m, { IEX: toPoints(days.get(m)?.blocks), PXIL: empty(), HPX: empty() }])) as MarketDetailData;
  }, [res, days]);

  // Day-ahead has no RTM: its rows are the markets the API sent (DAM / GDAM / HPDAM when it sent none).
  const markets = useMemo<readonly Market[]>(() => {
    if (!dayAhead) return MARKETS;
    const sent = MARKETS.filter((m) => days.has(m));
    return sent.length ? sent : MARKETS.filter((m) => m !== "RTM");
  }, [dayAhead, days]);

  const valuesOf = (m: Market) => {
    const day = days.get(m);
    if (!day) return null;
    if (mode === "average") {
      return Object.fromEntries(ROWS.map((r) => { const a = day.average?.[r.avg]; return [r.key, { f: a?.Forecasted ?? null, a: a?.Actual ?? null, m: a?.Mape ?? null }]; }));
    }
    const b = day.blocks.find((x) => x.Block === block) as unknown as Record<string, number | null> | undefined;
    return Object.fromEntries(ROWS.map((r) => [r.key, { f: b?.[r.key] ?? null, a: b?.[`actual_${r.key}`] ?? null, m: b?.[`${r.key}_mape`] ?? null }]));
  };

  // One exchange: wide bars (as Market Detail with one exchange on), a bit narrower with the table open.
  const pointWidth = Math.round(24 * (table ? 0.75 : 1));
  const currentBlock = res && date === getTodayDate() ? res.data.current_block ?? getCurrentBlock() : null;

  // Fill the window below the page's top edge (as Market Detail).
  const rootRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(160);
  useLayoutEffect(() => {
    const measure = () => { if (rootRef.current) setTop(rootRef.current.getBoundingClientRect().top + window.scrollY); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  // Three market rows share the scroll area's height; the fourth scrolls into view.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [areaH, setAreaH] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setAreaH(e.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const HEAD_H = 26, GAP = 8;
  const rowH = Math.max(MIN_ROW_H, Math.floor((areaH - HEAD_H - GAP * 4) / 3));

  return (
    <div
      ref={rootRef}
      className="-mx-2 -mt-4 flex min-h-[480px] flex-col overflow-hidden rounded-[10px] border border-border bg-background lg:-mx-6"
      style={{ height: `calc(100vh - ${top}px - 8px)`, marginBottom: -72 }}
    >
      {/* Toolbar: date and block on the left; the exchange (IEX only), Table and Block / Average on the right. */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2">
        <HeaderControls date={date} block={block} loading={loading} onDate={setDate} maxDate={dayAhead ? plusDays(7) : undefined} onBlock={(b) => { setBlock(b); setMode("block"); }} />
        <div className="flex items-center gap-1.5">
          <Toggle on label="IEX" onClick={() => {}} locked />
          <span className="mx-1.5 h-5 w-px bg-border" />
          {table && (
            <>
              <Toggle on={mode === "block"} label="Block" onClick={() => setMode("block")} />
              <Toggle on={mode === "average"} label="Average" onClick={() => setMode("average")} />
              <span className="mx-1.5 h-5 w-px bg-border" />
            </>
          )}
          <Toggle on={table} label="Table" onClick={() => setTable((t) => !t)} />
        </div>
      </div>
      {error && (
        <div className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[12px] text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5" />Forecast unreachable ({error})
        </div>
      )}
      {/* Charts and table cards share one scroll area; IEX heads the chart column. */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <div className="sticky top-0 z-10 flex gap-2 bg-background pt-2" style={{ height: HEAD_H + GAP }}>
          <div className="shrink-0" style={{ width: LABEL_W }} />
          <div className="flex-1 self-center text-center text-[12px] font-bold tracking-wide text-foreground">{EXCHANGE}</div>
          {table && (
            <div className="shrink-0 self-center px-1 text-[12px] font-semibold text-foreground" style={{ width: TABLE_W }}>
              {mode === "block" ? `Market Forecast · Block ${block}` : "Market Forecast · Day average"}
            </div>
          )}
        </div>
        {detail && (
          <div className="flex flex-col" style={{ gap: GAP }}>
            {markets.map((m) => (
              <MarketRow
                key={m} market={m} exchanges={[EXCHANGE]} data={detail} pointWidth={pointWidth} currentBlock={currentBlock} height={rowH}
                only={ONLY} after={table ? <ForecastTable market={m} values={valuesOf(m)} /> : undefined}
              />
            ))}
          </div>
        )}
        {!detail && loading && <div className="mt-2 h-64 animate-pulse rounded-[10px] bg-muted" />}
      </div>
    </div>
  );
}
