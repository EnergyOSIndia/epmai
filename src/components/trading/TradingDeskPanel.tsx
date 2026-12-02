// Optimization & Scheduling → Intra-day → Exchange: the exchange trading desk — scheduling, single /
// block bids and their approval, bid / submission / trade status — for each market (DAM, RTM,
// GDAM, HPDAM) and exchange (IEX, PXIL, HPX).
//
// RTM → Scheduling reads the RTM scheduler (GET /optimization/rtm-schedule) and "Run Scheduling" runs it.
// Every other view and market still uses `sampleDay` (deterministic per market / exchange / date), and their
// action buttons only show a notice until their APIs are ready.
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Download, Menu, RotateCw, Send } from "lucide-react";
import { cv } from "@/components/chart/colors";
import { KpiCard } from "@/components/dayahead/KpiCard";
import { BLOCKS, blockTime as startTime } from "@/lib/blocks";
import { todayIso } from "@/lib/dayahead";
import { cn } from "@/lib/utils";
import { fetchRtmDesk, runRtmSchedule, type RtmDesk } from "@/data/optimizationApi";

// ── Markets, exchanges, views ──────────────────────────────────────────────────────────────────
type MarketId = "dam" | "rtm" | "gdam" | "hpdam";
const MARKETS: { id: MarketId; name: string; desc: string }[] = [
  { id: "rtm", name: "RTM", desc: "Real-time market" },
  { id: "dam", name: "DAM", desc: "Day-ahead market" },
  { id: "gdam", name: "GDAM", desc: "Green day-ahead" },
  { id: "hpdam", name: "HPDAM", desc: "High-price day-ahead" },
];
const EXCHANGES = ["IEX", "PXIL", "HPX"] as const;
type Exchange = (typeof EXCHANGES)[number];

type ViewId = "sched" | "single" | "singleApp" | "block" | "blockApp" | "bidStatus" | "subStatus" | "trade";
const VIEWS: { id: ViewId; n: string }[] = [
  { id: "sched", n: "Scheduling" },
  { id: "single", n: "Single bid" },
  { id: "singleApp", n: "Single bid approval" },
  { id: "block", n: "Block bid" },
  { id: "blockApp", n: "Block bid approval" },
  { id: "bidStatus", n: "Bid status" },
  { id: "subStatus", n: "Submission status" },
  { id: "trade", n: "Trade status" },
];

/** RTM trades in half-hour sessions (2 blocks each); the day-ahead markets by the hour (4 blocks). */
const groupSize = (m: MarketId) => (m === "rtm" ? 2 : 4);
const groupName = (m: MarketId) => (m === "rtm" ? "Session" : "Hour");

// ── Sample data ────────────────────────────────────────────────────────────────────────────────
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const r1 = (v: number) => Math.round(v * 10) / 10;

type SourceRow = { n: string; v: number[] };
type Day = {
  forecast: number[]; supply: number[]; gap: number[]; acp: number[]; bid: number[]; traded: number[];
  sources: SourceRow[]; price: number[];
};
const SOURCE_NAMES = ["ISGS", "State thermal", "IPP", "Hydro", "Solar", "Wind", "Banking", "Bilateral", "Must-run", "Reserve"];
const PRICE_BASE: Record<MarketId, number> = { dam: 4200, rtm: 3900, gdam: 4700, hpdam: 9200 };

function sampleDay(market: MarketId, exchange: Exchange, date: string): Day {
  const rnd = rng(hash(`${market}|${exchange}|${date}`));
  const forecast: number[] = [], supply: number[] = [], gap: number[] = [], acp: number[] = [], bid: number[] = [], traded: number[] = [], price: number[] = [];
  for (let i = 0; i < BLOCKS; i++) {
    const h = i / 4;
    const f = 470 + 55 * Math.sin(((h - 7) / 24) * 2 * Math.PI) + 25 * Math.sin(((h - 17) / 12) * 2 * Math.PI) + (rnd() - 0.5) * 8;
    const g = 35 * Math.sin(((h - 3) / 24) * 2 * Math.PI) + 25 * Math.sin(((h - 13) / 8) * 2 * Math.PI) + (rnd() - 0.5) * 14;
    forecast.push(r1(f)); gap.push(r1(g)); supply.push(r1(f + g));
    const p = PRICE_BASE[market] * (1 + 0.45 * Math.sin(((h - 13) / 24) * 2 * Math.PI) + (rnd() - 0.5) * 0.25);
    acp.push(Math.round(Math.max(1500, Math.min(market === "hpdam" ? 20000 : 10000, p))));
    const b = Math.round(-g * (0.8 + rnd() * 0.2));
    bid.push(b); traded.push(Math.round(b * (0.7 + rnd() * 0.3)));
    price.push(market === "hpdam" ? 12000 : 40);
  }
  const sources = SOURCE_NAMES.map((n, k) => ({ n, v: forecast.map((f, i) => r1(Math.max(0, (f / SOURCE_NAMES.length) * (0.5 + ((k * 37 + i) % 11) / 10) + (rnd() - 0.5) * 6))) }));
  return { forecast, supply, gap, acp, bid, traded, sources, price };
}

/** The RTM desk as a Day: the chart's gap is the final gap (scheduled supply − forecast). */
function deskDay(d: RtmDesk): Day {
  const zero = d.demand.map(() => 0);
  return {
    forecast: d.demand, supply: d.supply, gap: d.final_gap, acp: d.price_rs_mwh, bid: zero, traded: zero,
    sources: d.categories.map((c) => ({ n: c.category, v: c.mw })), price: zero,
  };
}

/** The current IST block (0-based) and today's ISO date. */
function istNowBlock() {
  const t = new Date(Date.now() + 5.5 * 3600_000);
  return Math.min(BLOCKS - 1, t.getUTCHours() * 4 + Math.floor(t.getUTCMinutes() / 15));
}
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtDate = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d}-${m}-${y}`; };
/** A block's "start-end" time (0-based index): "15:00-15:15", the last one "23:45-24:00". */
const blockTime = (i: number) => `${startTime(i)}-${i + 1 >= BLOCKS ? "24:00" : startTime(i + 1)}`;
const slotLabel = (i: number) => `${blockTime(i).split("-")[0] ?? blockTime(i)}`;

// ── Shared bits ────────────────────────────────────────────────────────────────────────────────
const card = "rounded-xl border bg-card";
const th = "whitespace-nowrap border-b bg-muted px-2 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground";
const td = "num whitespace-nowrap border-b px-2 py-1 text-center text-[12px]";
const btn = "inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[12px] font-semibold transition-colors disabled:opacity-50";
const btnPrimary = cn(btn, "border-primary bg-primary text-primary-foreground hover:opacity-90");
const btnGhost = cn(btn, "bg-card hover:bg-accent");
const btnDanger = cn(btn, "border-destructive/40 text-destructive hover:bg-destructive/10");

function Segmented<T extends string>({ value, options, onChange, size = "md" }: {
  value: T; options: { id: T; n: string; title?: string }[]; onChange: (v: T) => void; size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex rounded-lg border bg-muted/60 p-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" title={o.title} onClick={() => onChange(o.id)}
          className={cn("rounded-md font-semibold transition-colors", size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-3 py-1 text-[12px]",
            value === o.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {o.n}
        </button>
      ))}
    </div>
  );
}

function Panel({ title, sub, action, children, className }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn(card, "flex min-w-0 flex-col p-3", className)}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold">{title}</h3>
          {sub && <p className="text-[11.5px] text-muted-foreground">{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function StatusChip({ s }: { s: string }) {
  const tone = /reject|fail|lapse|withdraw|cancel/i.test(s) ? "var(--neg-soft)" : /approv|submit|clear|success/i.test(s) ? "var(--pos-soft)" : /pend/i.test(s) ? "var(--warn-soft)" : "var(--info-soft)";
  return <span className="inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={{ background: tone }}>{s}</span>;
}

function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return <tr><td colSpan={cols} className="px-2 py-6 text-center text-[12px] text-muted-foreground">{text}</td></tr>;
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full border-collapse">
        <thead><tr>{head.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length ? rows.map((r, i) => <tr key={i} className="hover:bg-accent/40">{r.map((c, k) => <td key={k} className={td}>{c}</td>)}</tr>) : <EmptyRow cols={head.length} text={empty} />}
        </tbody>
      </table>
    </div>
  );
}

// ── Gap chart: surplus / deficit bars (left axis) with forecast and supply lines (right axis) ──
function GapChart({ day, from, to, bids }: { day: Day; from: number; to: number; bids?: number[] }) {
  const data = useMemo(() => {
    const out = [];
    for (let i = from; i < to; i++) {
      out.push({ b: String(i + 1), t: blockTime(i), gap: day.gap[i], forecast: day.forecast[i], supply: day.supply[i], bid: bids ? Math.abs(bids[i]) : undefined });
    }
    return out;
  }, [day, from, to, bids]);
  const AX = { fontSize: 11, fill: cv("--muted") };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -8 }}>
        <CartesianGrid stroke={cv("--muted")} strokeOpacity={0.18} vertical={false} />
        <XAxis dataKey="b" tick={AX} tickLine={false} axisLine={{ stroke: cv("--muted"), strokeOpacity: 0.4 }} interval="preserveStartEnd" />
        <YAxis yAxisId="gap" tick={AX} tickLine={false} axisLine={false} label={{ value: "Gap (MW)", angle: -90, position: "insideLeft", offset: 18, style: { ...AX, textAnchor: "middle" } }} />
        <YAxis yAxisId="mw" orientation="right" tick={AX} tickLine={false} axisLine={false} domain={["dataMin - 20", "dataMax + 20"]} tickFormatter={(v: number) => String(Math.round(v))} />
        <Tooltip
          contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
          labelFormatter={(_, p) => (p?.[0] ? `Block ${p[0].payload.b} · ${p[0].payload.t}` : "")}
          formatter={(v, n) => [`${Number(v).toFixed(1)} MW`, n === "gap" ? "Gap" : n === "bid" ? "Bid qty" : n === "forecast" ? "Forecast" : "Supply"]} />
        <Bar yAxisId="gap" dataKey="gap" radius={[3, 3, 0, 0]} maxBarSize={36}>
          {data.map((d) => <Cell key={d.b} fill={d.gap >= 0 ? "var(--pos-soft)" : "var(--neg-soft)"} stroke={d.gap >= 0 ? cv("--pos") : cv("--neg")} />)}
        </Bar>
        {bids && <Bar yAxisId="gap" dataKey="bid" fill={cv("--c-ipp")} fillOpacity={0.55} radius={[3, 3, 0, 0]} maxBarSize={36} />}
        <Line yAxisId="mw" dataKey="forecast" stroke={cv("--c-hydro")} strokeDasharray="5 4" dot={false} strokeWidth={1.6} />
        <Line yAxisId="mw" dataKey="supply" stroke={cv("--c-isgs")} dot={false} strokeWidth={1.8} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function ChartLegend({ items }: { items: { n: string; c: string; kind: "bar" | "line" | "dash" }[] }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-1 text-[11.5px] text-muted-foreground">
      {items.map((it) => (
        <span key={it.n} className="inline-flex items-center gap-1.5">
          {it.kind === "bar" ? <i className="inline-block h-2.5 w-2.5 rounded-sm border" style={{ background: it.c }} />
            : <i className="inline-block w-4" style={{ borderTop: `2px ${it.kind === "dash" ? "dashed" : "solid"} ${it.c}` }} />}
          {it.n}
        </span>
      ))}
    </div>
  );
}

// ── Block window: which groups (sessions / hours) the session table and chart show ─────────────
/** `lead`: how many sessions / hours before the current one a live day's window opens at. */
function useWindow(market: MarketId, nowB: number, span: number, live = true, lead = 1) {
  const g = groupSize(market), groups = BLOCKS / g;
  const nowG = Math.floor(nowB / g);
  // Today opens at the current session / hour; another day at the start of the day.
  const [start, setStart] = useState(() => (live ? Math.max(0, Math.min(groups - span, nowG - lead)) : 0));
  const s = Math.max(0, Math.min(groups - span, start));
  return { g, groups, nowG, start: s, end: s + span, prev: () => setStart(Math.max(0, s - span)), next: () => setStart(Math.min(groups - span, s + span)) };
}

function GroupHeader({ market, win, nowB, live }: { market: MarketId; win: ReturnType<typeof useWindow>; nowB: number; live: boolean }) {
  const cells: ReactNode[] = [], blocks: ReactNode[] = [];
  for (let k = win.start; k < win.end; k++) {
    const cur = live && k === win.nowG;
    cells.push(<th key={k} colSpan={win.g} className={cn(th, "text-center", cur && "bg-accent text-foreground")}>{groupName(market)} {k + 1}</th>);
    for (let j = 0; j < win.g; j++) {
      const i = k * win.g + j, past = live && i < nowB, now = live && i === nowB;
      blocks.push(
        <th key={i} className={cn("border-b px-1 py-1 text-center text-[10px] font-medium text-muted-foreground", now && "bg-accent")}>
          <span className={cn("mb-0.5 inline-block min-w-[26px] rounded px-1 text-[10.5px] font-bold text-white", past ? "bg-[color:var(--ch-c-isgs)]" : "bg-[color:var(--ch-demand)]")}>{i + 1}</span>
          <div className="num">{slotLabel(i)}</div>
        </th>,
      );
    }
  }
  return (<><tr><th className={cn(th, "sticky left-0 z-10 text-left")} rowSpan={2}>Row</th>{cells}</tr><tr>{blocks}</tr></>);
}

function WindowNav({ win, market }: { win: ReturnType<typeof useWindow>; market: MarketId }) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" aria-label="Earlier" onClick={win.prev} disabled={win.start === 0} className="grid h-7 w-7 place-items-center rounded-md border bg-card hover:bg-accent disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
      <span className="num px-1 text-[11.5px] text-muted-foreground">{groupName(market)} {win.start + 1}–{win.end}</span>
      <button type="button" aria-label="Later" onClick={win.next} disabled={win.end >= win.groups} className="grid h-7 w-7 place-items-center rounded-md border bg-card hover:bg-accent disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
    </div>
  );
}

// ── Views ──────────────────────────────────────────────────────────────────────────────────────
type ViewProps = { market: MarketId; exchange: Exchange; date: string; day: Day; nowB: number; live: boolean; notify: (s: string) => void };
type SchedProps = ViewProps & { desk?: RtmDesk; onRun?: () => void };

// The RTM Scheduling page's layout: a left column (RLDC revision, IDF forecast switch, actions), the
// gap chart beside it, then the schedule table across the full width — ~38 unlabeled rows as on the
// exchange desk (hover a row for its name), the forecast-price row highlighted.
const SCHED_EXTRA = Array.from({ length: 23 }, (_, k) => `Contract ${k + 1} (MW)`);

function schedRows(day: Day, seed: string) {
  const rnd = rng(hash(seed + "|sched"));
  // Contract rows: steady values that step now and then, as in the exchange's table.
  const extra = SCHED_EXTRA.map((n) => {
    const zero = rnd() < 0.3;
    let v = zero ? 0 : r1(rnd() * 60);
    const out: number[] = [];
    for (let i = 0; i < BLOCKS; i++) { if (!zero && rnd() < 0.04) v = r1(Math.max(0, v + (rnd() - 0.5) * 20)); out.push(v); }
    return { n, v: out };
  });
  const rows: { n: string; v: number[]; hi?: boolean; plain?: boolean }[] = [
    { n: "Gap (MW)", v: day.gap, plain: true },
    { n: "Final gap (MW)", v: day.gap.map((x) => r1(x * 0.98)), plain: true },
    { n: "Forecast price (₹/MWh)", v: day.acp, hi: true },
    { n: "Total supply (MW)", v: day.supply, plain: true },
    { n: "Forecast (MW)", v: day.forecast, plain: true },
    ...day.sources.map((x) => ({ n: x.n + " (MW)", v: x.v })),
    ...extra,
  ];
  return rows;
}

/** Rows from the RTM scheduler: gaps, price, totals, then each category and each plant (scheduled MW). */
function deskRows(d: RtmDesk) {
  return [
    { n: "Gap (MW)", v: d.gap, plain: true },
    { n: "Final gap (MW)", v: d.final_gap, plain: true },
    { n: "Forecast price (₹/MWh)", v: d.price_rs_mwh, hi: true },
    { n: "Total supply (MW)", v: d.supply, plain: true },
    { n: "Forecast (MW)", v: d.demand, plain: true },
    ...d.categories.map((c) => ({ n: `${c.category} (MW)`, v: c.mw })),
    ...d.plants.map((p) => ({ n: `${p.plant} (MW)`, v: p.mw })),
  ] as { n: string; v: number[]; hi?: boolean; plain?: boolean }[];
}

function SchedulingView({ market, exchange, date, day, nowB, live, notify, desk, onRun }: SchedProps) {
  const g = groupSize(market), span = 20 / g; // 20 blocks: 10 RTM sessions or 5 hours
  // The left panel covers the first PANEL_COLS block columns and the chart the rest. Today opens so
  // the chart starts at the current session / hour (the table shows the ones before it under the
  // panel); another day opens at Session 1 / Hour 1. ‹ › move on through the day.
  const PANEL_COLS = 4;
  const win = useWindow(market, nowB, span, live, PANEL_COLS / g);
  const from = win.start * g, to = win.end * g;
  const [idf, setIdf] = useState<"Auto" | "Manual">("Manual");
  const rows = useMemo(() => (desk ? deskRows(desk) : schedRows(day, `${market}|${exchange}|${date}`)), [desk, day, market, exchange, date]);
  const data = useMemo(() => Array.from({ length: to - from }, (_, k) => {
    const i = from + k;
    return { b: String(i + 1), t: blockTime(i), gap: day.gap[i], forecast: day.forecast[i], supply: day.supply[i] };
  }), [day, from, to]);
  const AX = { fontSize: 11, fill: cv("--muted") };
  const isNow = (i: number) => live && i === nowB;
  const dark = "rounded-lg px-4 py-3 text-[13px]";
  const darkStyle = { background: "var(--sidebar)", color: "var(--sidebar-fg)" };
  const action = (label: string, color: string, onClick?: () => void) => (
    <button key={label} type="button" onClick={onClick ?? (() => notify(`${label} will be connected to the API.`))}
      className="h-9 w-full rounded-md text-[13px] font-medium text-white shadow-sm transition-opacity hover:opacity-90" style={{ background: color }}>{label}</button>
  );
  const head = "border border-white/10 px-1 py-1.5 text-center text-[11px] font-semibold";
  const AXW = 52; // each Y-axis' width
  // Layout as on the exchange's RTM Scheduling page: the table's 20 block columns run the full width;
  // the left panel sits over the first 4 and the chart over the other 16 — one bar per column, each
  // bar right above its block. Column width c = (W − AXW) / 20 (the right axis hangs past the table):
  // left panel = 4c − AXW (the chart's left axis fills the rest of column 4), chart = 16c + 2·AXW.
  const cols = `calc((100% - ${AXW}px) * ${PANEL_COLS / 20} - ${AXW}px) calc((100% - ${AXW}px) * ${(20 - PANEL_COLS) / 20} + ${2 * AXW}px)`;
  return (
    <div className="overflow-x-auto rounded-xl border bg-card p-3">
      <div className="min-w-[1180px]">
        <div className="grid" style={{ gridTemplateColumns: cols }}>
          {/* Left panel */}
          <div className="flex min-w-0 flex-col gap-2.5 pr-3">
            <div className={dark} style={darkStyle}>
              <div>RLDC Revision No: <b>113</b></div>
              <div className="mt-1.5">Published Time: <span className="num">{date}T16:03:01</span></div>
            </div>
            <div className={cn(dark, "text-center")} style={darkStyle}>
              <div className="font-semibold">IDF Forecast Switch</div>
              <div className="mt-2 inline-flex w-full rounded-md bg-white/90 p-0.5">
                {(["Auto", "Manual"] as const).map((m) => (
                  <button key={m} type="button" onClick={() => setIdf(m)}
                    className={cn("flex-1 rounded py-1 text-[12px] font-medium", idf === m ? "text-white" : "text-slate-500")}
                    style={idf === m ? { background: cv("--demand") } : undefined}>{m}</button>
                ))}
              </div>
              <div className="mt-1.5 text-right text-[11px]">Active in system: <b>{idf}</b></div>
            </div>
            {action("Download Report", cv("--pos"))}
            {action("Run with Exchange", cv("--c-ipp"))}
            {action("Run Scheduling", cv("--pos"), onRun)}
            {action("Download Snapshot", cv("--pos"))}
            {action("Forecast Decision Graph", cv("--c-ipp"))}
          </div>

          {/* Gap chart: the last 16 blocks of the window, each bar over its table column */}
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center justify-between">
              <button type="button" aria-label="Earlier" onClick={win.prev} disabled={win.start === 0} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent disabled:opacity-30"><ChevronLeft className="h-5 w-5" /></button>
              <ChartLegend items={[{ n: "Forecast", c: cv("--c-hydro"), kind: "dash" }, { n: "Total Supply", c: cv("--c-isgs"), kind: "line" }, { n: "Surplus", c: cv("--pos"), kind: "bar" }, { n: "Deficit", c: cv("--neg"), kind: "bar" }]} />
              <div className="flex items-center">
                <button type="button" aria-label="Later" onClick={win.next} disabled={win.end >= win.groups} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent disabled:opacity-30"><ChevronRight className="h-5 w-5" /></button>
                <button type="button" aria-label="Chart menu" onClick={() => notify("Chart export will be added.")} className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent"><Menu className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="h-[380px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.slice(PANEL_COLS)} margin={{ top: 8, right: 0, bottom: 4, left: 0 }} barCategoryGap={0}>
                  <CartesianGrid stroke={cv("--muted")} strokeOpacity={0.15} vertical={false} />
                  <XAxis dataKey="b" hide />
                  <YAxis yAxisId="gap" width={AXW} tick={AX} tickLine={false} axisLine={false} label={{ value: "Gap (MW)", angle: -90, position: "insideLeft", style: { ...AX, textAnchor: "middle" } }} />
                  <YAxis yAxisId="mw" width={AXW} orientation="right" tick={AX} tickLine={false} axisLine={false} domain={["dataMin - 20", "dataMax + 20"]} tickFormatter={(v: number) => String(Math.round(v))}
                    label={{ value: "Demand (MW)", angle: 90, position: "insideRight", style: { ...AX, textAnchor: "middle" } }} />
                  <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
                    labelFormatter={(_, p) => (p?.[0] ? `Block ${p[0].payload.b} · ${p[0].payload.t}` : "")}
                    formatter={(v, n) => [`${Number(v).toFixed(1)} MW`, n === "gap" ? "Gap" : n === "forecast" ? "Forecast" : "Total supply"]} />
                  <ReferenceLine yAxisId="gap" y={0} stroke={cv("--neg")} strokeWidth={1.5} />
                  {/* minPointSize: a block with a gap near 0 still gets a visible bar */}
                  <Bar yAxisId="gap" dataKey="gap" isAnimationActive={false} minPointSize={3}>
                    {data.slice(PANEL_COLS).map((d) => <Cell key={d.b} fill={d.gap >= 0 ? "var(--pos-soft)" : "var(--neg-soft)"} stroke={d.gap >= 0 ? cv("--pos") : cv("--neg")} strokeOpacity={0.6} />)}
                  </Bar>
                  <Line yAxisId="mw" dataKey="forecast" stroke={cv("--c-hydro")} strokeDasharray="5 4" dot={false} strokeWidth={1.4} isAnimationActive={false} />
                  <Line yAxisId="mw" dataKey="supply" stroke={cv("--c-isgs")} dot={false} strokeWidth={1.6} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-1 flex justify-end gap-1.5" style={{ marginRight: AXW }}>
              <button type="button" onClick={() => notify("Edit schedule will be connected to the API.")} className="h-7 rounded px-2.5 text-[11.5px] font-medium text-white hover:opacity-90" style={{ background: cv("--c-ipp") }}>Edit Schedule</button>
              <button type="button" onClick={() => notify("Download schedule will be connected to the API.")} className="h-7 rounded border px-2.5 text-[11.5px] font-medium hover:bg-accent" style={{ borderColor: cv("--pos"), color: cv("--pos") }}>Download Schedule</button>
            </div>
          </div>
        </div>

        {/* Schedule table: full width (less the right axis), 20 equal block columns */}
        <div className="mt-3" style={{ marginRight: AXW }}>
          <table className="w-full table-fixed border-collapse">
            <thead style={darkStyle}>
              <tr>
                {Array.from({ length: win.end - win.start }, (_, k) => {
                  const s = win.start + k, cur = live && s === win.nowG;
                  return <th key={s} colSpan={g} className={head} style={cur ? { background: "var(--info-soft)", color: cv("--c-isgs") } : undefined}>{groupName(market)} {s + 1}</th>;
                })}
              </tr>
              <tr>
                {Array.from({ length: to - from }, (_, k) => {
                  const i = from + k, past = live && i < nowB;
                  const [a, b] = blockTime(i).split("-");
                  return (
                    <th key={i} className={cn(head, "font-medium")} style={isNow(i) ? { background: "var(--pos-soft)", color: "hsl(var(--foreground))" } : undefined}>
                      <span className="inline-block w-full max-w-[44px] rounded px-1 text-[11px] font-bold text-white" style={{ background: past ? cv("--c-isgs") : cv("--demand") }}>{i + 1}</span>
                      <div className="num mt-0.5">{a}</div><div className="leading-none">-</div><div className="num">{b}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.n} title={r.n} className={r.hi ? "font-medium text-white" : "hover:bg-accent/40"} style={r.hi ? { background: cv("--c-isgs") } : undefined}>
                  {r.v.slice(from, to).map((v, k) => (
                    <td key={k} className={cn("num border-b px-1 py-2 text-center text-[11.5px]", !r.hi && !r.plain && v !== 0 && "text-[color:var(--ch-pos)]", isNow(from + k) && !r.hi && "bg-[color:var(--pos-soft)]")}>
                      {r.hi ? Math.round(v) : v === 0 ? 0 : v.toFixed(1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function SingleBidView({ market, day, nowB, live, notify, approval }: ViewProps & { approval?: boolean }) {
  const win = useWindow(market, nowB, market === "rtm" ? 9 : 6, live);
  const from = win.start * win.g, to = win.end * win.g;
  // Blocks that can still be bid: after the current one today, all of them for a later date.
  const open = (i: number) => !live || i > nowB + 1;
  const [qty, setQty] = useState<Record<number, number>>({});
  const [sel, setSel] = useState<Record<number, boolean>>({});
  const [side, setSide] = useState<"Sell" | "Buy">("Sell");
  const q = (i: number) => qty[i] ?? (open(i) ? Math.max(0, Math.round(Math.abs(day.gap[i]))) : 0);
  const bids = useMemo(() => day.gap.map((_, i) => (sel[i] ?? open(i) ? q(i) : 0)), [day, qty, sel]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows: { n: string; v: (i: number) => ReactNode }[] = [
    { n: "Single bid qty (MW)", v: (i) => bids[i].toFixed(1) },
    { n: "Block bid qty (MW)", v: () => 0 },
    { n: "Reserved (MW)", v: () => 0 },
    { n: "Forecast (MW)", v: (i) => Math.round(day.forecast[i]) },
    { n: "Expected ACP (₹/MWh)", v: (i) => day.acp[i].toLocaleString("en-IN") },
    ...day.sources.slice(0, 6).map((s) => ({ n: s.n + " (MW)", v: (i: number) => s.v[i].toFixed(1) })),
  ];
  const plantRows = [
    { plant: "Must_Plants", cat: "Must_Plants_cat", px: 200 },
    { plant: "Thermal_Pool", cat: "Thermal_cat", px: 3200 },
  ];
  const statusOf = (i: number) => (open(i) ? (approval ? "Pending approval" : "Draft") : "Cancelled for resubmission");
  return (
    <div className="flex flex-col gap-3">
      <Panel title={approval ? "Single bids to approve" : "Single bid"} sub={`${groupName(market)}s ${win.start + 1}–${win.end} · purple = bid quantity`}
        action={<WindowNav win={win} market={market} />}>
        <div className="h-[240px]"><GapChart day={day} from={from} to={to} bids={bids} /></div>
        <ChartLegend items={[{ n: "Forecast", c: cv("--c-hydro"), kind: "dash" }, { n: "Supply", c: cv("--c-isgs"), kind: "line" }, { n: "Surplus", c: "var(--pos-soft)", kind: "bar" }, { n: "Deficit", c: "var(--neg-soft)", kind: "bar" }, { n: "Bid qty", c: cv("--c-ipp"), kind: "bar" }]} />
      </Panel>
      <Panel title="Bid quantity by block"
        action={!approval && <div className="flex flex-wrap items-center gap-1.5">
          <Segmented value={side} onChange={setSide} options={[{ id: "Sell", n: "Sell" }, { id: "Buy", n: "Buy" }]} size="sm" />
          <button type="button" className={btnGhost} onClick={() => notify("Upload will be connected to the API.")}>Upload</button>
          <button type="button" className={btnGhost} onClick={() => notify("Latest data will be loaded from the API.")}><RotateCw className="h-3.5 w-3.5" />Get latest data</button>
          <button type="button" className={btnPrimary} onClick={() => notify(`${side} bid for ${Object.values(bids).filter(Boolean).length} blocks will be sent for approval once the API is connected.`)}><Send className="h-3.5 w-3.5" />Bid</button>
          <button type="button" className={btnDanger} onClick={() => notify("Withdraw bid will be connected to the API.")}>Withdraw bid</button>
        </div>}>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full border-collapse">
            <thead><GroupHeader market={market} win={win} nowB={nowB} live={live} /></thead>
            <tbody>
              <tr className="bg-[color:var(--pos-soft)]">
                <td className="sticky left-0 z-10 whitespace-nowrap border-b bg-card px-2 py-1 text-left text-[11.5px] font-semibold">Bid (MW)</td>
                {Array.from({ length: to - from }, (_, k) => {
                  const i = from + k, ok = open(i);
                  return (
                    <td key={i} className="border-b px-1 py-1 text-center">
                      {approval ? <span className="num text-[12px] font-semibold">{q(i).toFixed(1)}</span> : (
                        <div className="flex flex-col items-center gap-0.5">
                          <input type="checkbox" aria-label={`Bid block ${i + 1}`} disabled={!ok} checked={(sel[i] ?? ok) && ok}
                            onChange={(e) => setSel((s) => ({ ...s, [i]: e.target.checked }))} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
                          <input type="number" aria-label={`Quantity block ${i + 1}`} disabled={!ok} value={q(i)}
                            onChange={(e) => setQty((s) => ({ ...s, [i]: Number(e.target.value) }))}
                            className="num h-6 w-14 rounded border bg-card px-1 text-center text-[11.5px] disabled:opacity-50" />
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
              {rows.map((r) => (
                <tr key={r.n} className={cn("hover:bg-accent/40", r.n.startsWith("Forecast") && "bg-primary/10 font-semibold")}>
                  <td className="sticky left-0 z-10 whitespace-nowrap border-b bg-card px-2 py-1 text-left text-[11.5px] font-medium">{r.n}</td>
                  {Array.from({ length: to - from }, (_, k) => <td key={k} className={td}>{r.v(from + k)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Bid by plant" sub="Volume and price per block, with its exchange split and approval trail">
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={cn(th, "text-left")} rowSpan={2}>Plant</th><th className={th} rowSpan={2}>Category</th><th className={th} rowSpan={2}>PX price (₹/MWh)</th>
                {Array.from({ length: Math.min(8, to - from) }, (_, k) => <th key={k} colSpan={2} className={cn(th, "text-center")}>{blockTime(from + k)}</th>)}
              </tr>
              <tr>{Array.from({ length: Math.min(8, to - from) }, (_, k) => <Fragment key={k}><th className={th}>Volume</th><th className={th}>Price</th></Fragment>)}</tr>
            </thead>
            <tbody>
              <tr className="font-semibold">
                <td colSpan={3} className="border-b px-2 py-1 text-[12px]">Total bid volume</td>
                {Array.from({ length: Math.min(8, to - from) }, (_, k) => <Fragment key={k}><td className={td}>{q(from + k).toFixed(1)}</td><td className={td}>{day.price[from + k]}</td></Fragment>)}
              </tr>
              {plantRows.map((p, pi) => (
                <tr key={p.plant} className="hover:bg-accent/40">
                  <td className="border-b px-2 py-1 text-[12px]">{p.plant}</td><td className={td}>{p.cat}</td><td className={td}>{p.px}</td>
                  {Array.from({ length: Math.min(8, to - from) }, (_, k) => <Fragment key={k}><td className={td}>{(q(from + k) * (pi === 0 ? 1 : 0)).toFixed(1)}</td><td className={td}>{pi === 0 ? day.price[from + k] : 0}</td></Fragment>)}
                </tr>
              ))}
              {[
                ["Exchange split", () => "IEX-100 · PXIL-0"],
                ["Revision no.", () => "3"],
                ["Prepared by", () => "Ptcindia"],
                ["Prepared at", () => "15:55"],
              ].map(([n, f]) => (
                <tr key={n as string}>
                  <td colSpan={3} className="border-b px-2 py-1 text-[12px] font-medium">{n as string}</td>
                  {Array.from({ length: Math.min(8, to - from) }, (_, k) => <td key={k} colSpan={2} className={td}>{(f as () => string)()}</td>)}
                </tr>
              ))}
              <tr>
                <td colSpan={3} className="border-b px-2 py-1 text-[12px] font-medium">Status</td>
                {Array.from({ length: Math.min(8, to - from) }, (_, k) => <td key={k} colSpan={2} className={td}><StatusChip s={statusOf(from + k)} /></td>)}
              </tr>
            </tbody>
          </table>
        </div>
        {approval && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button type="button" className={btnGhost} onClick={() => notify("Select all actions will be connected to the API.")}>Select all actions</button>
            <button type="button" className={btnPrimary} onClick={() => notify("Approve all will be connected to the API.")}>Approve all</button>
            <button type="button" className={btnDanger} onClick={() => notify("Reject all will be connected to the API.")}>Reject all</button>
            <button type="button" className={btnGhost} onClick={() => notify("View bid will be connected to the API.")}>View bid</button>
          </div>
        )}
      </Panel>
    </div>
  );
}

function BlockBidView({ market, exchange, date, day, nowB, live, notify, approval }: ViewProps & { approval?: boolean }) {
  const win = useWindow(market, nowB, market === "rtm" ? 8 : 6, live);
  const from = win.start * win.g, to = win.end * win.g;
  const [form, setForm] = useState({ type: "Sell", session: String(win.start + 1), qty: "", price: "0", bids: "1" });
  const [filters, setFilters] = useState({ Pending: true, Approved: true, Rejected: false, Lapse: false });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const sel = "h-8 w-full min-w-0 rounded-md border bg-card px-2 text-[12px]";
  const ready = Number(form.qty) > 0 && Number(form.bids) > 0;
  const g = groupSize(market), s0 = (Number(form.session) - 1) * g;
  return (
    <div className="flex flex-col gap-3">
      <Panel title={approval ? "Block bids to approve" : "Block bid"} sub={`${exchange} · ${MARKETS.find((m) => m.id === market)!.name} · ${fmtDate(date)}`} action={<WindowNav win={win} market={market} />}>
        <div className="h-[240px]"><GapChart day={day} from={from} to={to} /></div>
        <ChartLegend items={[{ n: "Forecast", c: cv("--c-hydro"), kind: "dash" }, { n: "Supply", c: cv("--c-isgs"), kind: "line" }, { n: "Surplus", c: "var(--pos-soft)", kind: "bar" }, { n: "Deficit", c: "var(--neg-soft)", kind: "bar" }]} />
      </Panel>
      {!approval && (
        <Panel title="Bid creation">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-9">
            {([
              ["Exchange", <select key="e" className={sel} value={exchange} disabled><option>{exchange}</option></select>],
              ["Market", <select key="m" className={sel} value={market} disabled><option value={market}>{MARKETS.find((m) => m.id === market)!.name}</option></select>],
              ["Type", <select key="t" className={sel} value={form.type} onChange={set("type")}><option>Sell</option><option>Buy</option></select>],
              ["Date", <input key="d" className={sel} value={fmtDate(date)} readOnly />],
              [`Trade ${groupName(market).toLowerCase()}`, <select key="s" className={sel} value={form.session} onChange={set("session")}>{Array.from({ length: BLOCKS / g }, (_, k) => <option key={k} value={k + 1} disabled={live && (k + 1) * g - 1 <= nowB}>{k + 1}</option>)}</select>],
              ["Time block", <input key="tb" className={sel} value={`${slotLabel(s0)} – ${blockTime(s0 + g - 1).split("-")[1] ?? ""}`} readOnly />],
              ["Quantum (MW)", <input key="q" type="number" className={sel} placeholder="Qty" value={form.qty} onChange={set("qty")} />],
              ["Bid price (₹/MWh)", <input key="p" type="number" className={sel} value={form.price} onChange={set("price")} />],
              ["No. of bids", <input key="n" type="number" className={sel} value={form.bids} onChange={set("bids")} />],
            ] as [string, ReactNode][]).map(([l, c]) => (
              <label key={l} className="flex min-w-0 flex-col gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{l}{c}</label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button type="button" className={btnPrimary} disabled={!ready} onClick={() => notify("Submit for approval will be connected to the API.")}><Send className="h-3.5 w-3.5" />Submit for approval</button>
            {!ready && <span className="text-[11.5px] text-muted-foreground">Fill the quantum and number of bids to submit.</span>}
          </div>
        </Panel>
      )}
      <Panel title={approval ? "Pending block bids" : "Pending bids"}
        action={<div className="flex flex-wrap items-center gap-3 text-[12px]">{(Object.keys(filters) as (keyof typeof filters)[]).map((k) => (
          <label key={k} className="inline-flex items-center gap-1"><input type="checkbox" checked={filters[k]} onChange={(e) => setFilters((f) => ({ ...f, [k]: e.target.checked }))} className="accent-[hsl(var(--primary))]" />{k}</label>
        ))}</div>}>
        <SimpleTable empty="No pending bids" rows={[]}
          head={["Bid date", "Exchange", "Market", "Type", "Trade session", "Time block", "Quantum (MW)", "Bid price (₹/MWh)", "Selected for", "No. of bids", ...(approval ? ["Remark", "Exchange split"] : ["Created by", "Created time"]), "Status"]} />
        {approval && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button type="button" className={btnGhost} onClick={() => notify("Confirm will be connected to the API.")}>Confirm</button>
            <button type="button" className={btnPrimary} onClick={() => notify("Approve all will be connected to the API.")}>Approve all</button>
            <button type="button" className={btnDanger} onClick={() => notify("Reject all will be connected to the API.")}>Reject all</button>
            <button type="button" className={btnDanger} onClick={() => notify("Withdraw bid will be connected to the API.")}>Withdraw bid</button>
            <button type="button" className={btnPrimary} onClick={() => notify("Submit to exchange will be connected to the API.")}><Send className="h-3.5 w-3.5" />Submit to exchange</button>
            <button type="button" className={btnGhost} onClick={() => notify("IEX Excel download will be connected to the API.")}><Download className="h-3.5 w-3.5" />IEX Excel</button>
            <button type="button" className={btnGhost} onClick={() => notify("PXIL Excel download will be connected to the API.")}><Download className="h-3.5 w-3.5" />PXIL Excel</button>
          </div>
        )}
      </Panel>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title="Bid history">
          <SimpleTable empty="No history records found" rows={[]} head={["Bid date", "Exchange", "Order ID", "Type", "Trade session", "Time block", "Quantum (MW)", "Bid price", "Ref no.", "Status", "Withdraw"]} />
        </Panel>
        <Panel title="Bid reserve">
          <SimpleTable empty="No reserved records found" rows={[]} head={["Bid date", "Exchange", "Market", "Type", "Trade session", "Time block", "Quantum (MW)", "Bid price", "No. of bids", "Status"]} />
        </Panel>
      </div>
    </div>
  );
}

function BidStatusView({ market, exchange, day, nowB, live, notify }: ViewProps) {
  const upTo = live ? nowB + 1 : BLOCKS;
  const data = useMemo(() => Array.from({ length: BLOCKS }, (_, i) => ({
    b: String(i + 1), t: blockTime(i), acp: i < upTo ? day.acp[i] : null, bid: day.bid[i], traded: i < upTo ? day.traded[i] : null,
  })), [day, upTo]);
  const AX = { fontSize: 11, fill: cv("--muted") };
  const rows = Array.from({ length: BLOCKS }, (_, i) => i).filter((i) => i < upTo).map((i) => {
    const has = day.bid[i] !== 0;
    return [
      blockTime(i), has ? 1 : 0,
      has ? <StatusChip s="Submitted" /> : "—",
      has ? `${Math.abs(day.bid[i])}@1` : "—",
      has ? "1_1" : "0_0",
      has ? <span className="text-[11px] leading-tight">0@0 · 0@1 · {day.bid[i] * 10}@2 · {day.bid[i] * 10}@10000</span> : "—",
      has ? <StatusChip s="Accepted" /> : "—",
      "—", "—",
      i < upTo ? day.acp[i].toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—",
      <span className={day.traded[i] < 0 ? "text-[color:var(--ch-pos)]" : "text-[color:var(--ch-neg)]"}>{day.traded[i].toFixed(2)}</span>,
    ];
  });
  return (
    <div className="flex flex-col gap-3">
      <Panel title={`Market by exchange · ${exchange}`} sub={`${MARKETS.find((m) => m.id === market)!.name}: area-clearing price, bidded and traded volume per block`}>
        <div className="h-[260px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: -8 }}>
              <CartesianGrid stroke={cv("--muted")} strokeOpacity={0.18} vertical={false} />
              <XAxis dataKey="b" tick={AX} tickLine={false} interval={11} />
              <YAxis yAxisId="mw" tick={AX} tickLine={false} axisLine={false} />
              <YAxis yAxisId="px" orientation="right" tick={AX} tickLine={false} axisLine={false} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
              <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
                labelFormatter={(_, p) => (p?.[0] ? `Block ${p[0].payload.b} · ${p[0].payload.t}` : "")}
                formatter={(v, n) => (n === "acp" ? [`₹${Number(v).toLocaleString("en-IN")}/MWh`, "ACP"] : [`${v} MW`, n === "bid" ? "Bidded" : "Traded"])} />
              <Bar yAxisId="mw" dataKey="bid" fill={cv("--sell")} fillOpacity={0.35} maxBarSize={10} />
              <Bar yAxisId="mw" dataKey="traded" fill={cv("--c-ipp")} fillOpacity={0.75} maxBarSize={10} />
              <Line yAxisId="px" dataKey="acp" stroke={cv("--neg")} dot={false} strokeWidth={1.6} connectNulls={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <ChartLegend items={[{ n: "ACP", c: cv("--neg"), kind: "line" }, { n: "Bidded", c: cv("--sell"), kind: "bar" }, { n: "Traded", c: cv("--c-ipp"), kind: "bar" }]} />
      </Panel>
      <Panel title="Bid status" sub={`Last updated ${live ? blockTime(nowB).split("-")[0] : "end of day"}`}
        action={<div className="flex gap-1.5">
          <button type="button" className={btnGhost} onClick={() => notify("Report download will be connected to the API.")}><Download className="h-3.5 w-3.5" />Download report</button>
          <button type="button" className={btnPrimary} onClick={() => notify("Exchange status will be fetched from the API.")}><RotateCw className="h-3.5 w-3.5" />Get exchange status</button>
        </div>}>
        <div className="max-h-[480px] overflow-auto">
          <SimpleTable empty="No bids for this date" rows={rows}
            head={["Time block", "Revision", "Status", "Single bid", "Submitted revision", "Single bid submitted", "Single bid status", "Block bid submitted", "Block bid status", "ACP (₹/MWh)", "Cleared volume (MW)"]} />
        </div>
      </Panel>
    </div>
  );
}

function SubmissionStatusView({ notify }: ViewProps) {
  return (
    <Panel title="Block bid submission status" sub="Every request sent to the exchange and its response"
      action={<button type="button" className={btnGhost} onClick={() => notify("Report download will be connected to the API.")}><Download className="h-3.5 w-3.5" />Download report</button>}>
      <SimpleTable empty="No block bid submission status data available" rows={[]} head={["Timestamp", "Bid block", "Bid type", "Delivery date", "Correlation ID", "Request", "Response", "Remark"]} />
    </Panel>
  );
}

function TradeStatusView({ date, day, nowB, live, notify }: ViewProps) {
  const upTo = live ? nowB + 1 : BLOCKS;
  const rows = Array.from({ length: upTo }, (_, i) => [
    fmtDate(date), blockTime(i),
    <span className={day.traded[i] < 0 ? "text-[color:var(--ch-pos)]" : "text-[color:var(--ch-neg)]"}>{day.traded[i]}</span>,
    0,
    <span className={day.traded[i] < 0 ? "text-[color:var(--ch-pos)]" : "text-[color:var(--ch-neg)]"}>{day.traded[i]}</span>,
    day.acp[i].toLocaleString("en-IN"),
  ]);
  const sold = day.traded.slice(0, upTo).filter((v) => v < 0).reduce((s, v) => s - v, 0) / 4;
  const bought = day.traded.slice(0, upTo).filter((v) => v > 0).reduce((s, v) => s + v, 0) / 4;
  const avgAcp = day.acp.slice(0, upTo).reduce((s, v) => s + v, 0) / Math.max(1, upTo);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        <KpiCard title="Sold" strip={cv("--pos")} value={`${sold.toFixed(1)} MWh`} caption="Cleared sell volume" />
        <KpiCard title="Bought" strip={cv("--neg")} value={`${bought.toFixed(1)} MWh`} caption="Cleared buy volume" />
        <KpiCard title="Average ACP" strip={cv("--demand")} value={`₹${Math.round(avgAcp).toLocaleString("en-IN")}`} caption="per MWh" />
        <KpiCard title="Blocks traded" strip={cv("--c-isgs")} value={`${day.traded.slice(0, upTo).filter((v) => v !== 0).length} / ${BLOCKS}`} caption={live ? "so far today" : "for the day"} />
      </div>
      <Panel title="Trade status" action={<button type="button" className={btnGhost} onClick={() => notify("Report download will be connected to the API.")}><Download className="h-3.5 w-3.5" />Download report</button>}>
        <div className="max-h-[560px] overflow-auto">
          <SimpleTable empty="No trades for this date" rows={rows} head={["Date", "Time block", "Single bid (MW)", "Block bid (MW)", "Cleared volume (MW)", "ACP (₹/MWh)"]} />
        </div>
      </Panel>
    </div>
  );
}

// ── The desk ───────────────────────────────────────────────────────────────────────────────────
export function TradingDeskPanel() {
  const today = todayIso();
  const [market, setMarket] = useState<MarketId>("rtm");
  const [exchange, setExchange] = useState<Exchange>("IEX");
  const [view, setView] = useState<ViewId>("sched");
  // The day-ahead markets trade for tomorrow; RTM for today.
  const [dateBy, setDateBy] = useState<Partial<Record<MarketId, string>>>({});
  const date = dateBy[market] ?? (market === "rtm" ? today : addDays(today, 1));
  const setDate = (d: string) => setDateBy((s) => ({ ...s, [market]: d }));
  const [notice, setNotice] = useState<string | null>(null);
  const nowB = istNowBlock();
  const live = date === today;

  // RTM Scheduling comes from the RTM scheduler; refetched after "Run Scheduling".
  const useDesk = market === "rtm" && view === "sched";
  const [desk, setDesk] = useState<{ date: string; data: RtmDesk } | null>(null);
  const [deskFailure, setDeskFailure] = useState<{ date: string; message: string } | null>(null);
  const [deskRefresh, setDeskRefresh] = useState(0);
  useEffect(() => {
    if (!useDesk) return;
    let alive = true;
    fetchRtmDesk(date)
      .then((d) => { if (alive) { setDesk({ date, data: d }); setDeskFailure(null); } })
      .catch((e: Error) => { if (alive) setDeskFailure({ date, message: e.message }); });
    return () => { alive = false; };
  }, [useDesk, date, deskRefresh]);
  const deskData = useDesk && desk?.date === date ? desk.data : undefined;
  const deskError = deskFailure?.date === date ? deskFailure.message : null;
  const runScheduling = async () => {
    if (!live) { setNotice("Run Scheduling plans today from the next gate closure; switch the trade date to today."); return; }
    setNotice("Running RTM scheduling…");
    try {
      const r = await runRtmSchedule();
      setNotice(`RTM scheduling done: blocks ${r.from.block}–${r.to.block}, ${r.plants_moved.length} plants stepped, buy ${r.buy_mu} MU, sell ${r.sell_mu} MU.`);
      setDeskRefresh((n) => n + 1);
    } catch (e) {
      setNotice(`RTM scheduling failed: ${(e as Error).message}`);
    }
  };

  const day = useMemo(() => (deskData ? deskDay(deskData) : sampleDay(market, exchange, date)), [deskData, market, exchange, date]);
  const props: ViewProps = { market, exchange, date, day, nowB, live, notify: setNotice };
  const key = `${market}|${exchange}|${date}|${view}`;

  return (
    <div className="flex flex-col gap-3">
      {/* Desk views, then market / exchange / date on the same row (wrapping on narrow screens) */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-xl border bg-card p-1">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" onClick={() => { setView(v.id); setNotice(null); }}
              className={cn("rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-colors", view === v.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
              {v.n}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border bg-card px-2 py-1" title={MARKETS.find((m) => m.id === market)!.desc}>
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Market</span>
            <Segmented value={market} onChange={(m) => { setMarket(m); setNotice(null); }} options={MARKETS.map((m) => ({ id: m.id, n: m.name, title: m.desc }))} size="sm" />
          </div>
          <div className="flex items-center gap-2 rounded-xl border bg-card px-2 py-1">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Exchange</span>
            <Segmented value={exchange} onChange={(e) => { setExchange(e); setNotice(null); }} options={EXCHANGES.map((e) => ({ id: e, n: e }))} size="sm" />
          </div>
          <div className="flex items-center gap-1.5 rounded-xl border bg-card px-2 py-1" title={live ? `Block ${nowB + 1} · ${blockTime(nowB)}` : date > today ? "Upcoming" : "Past day"}>
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{market === "rtm" ? "Trade date" : "Delivery date"}</span>
            <button type="button" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))} className="grid h-6 w-6 place-items-center rounded-md border bg-card hover:bg-accent"><ArrowLeft className="h-3.5 w-3.5" /></button>
            <span className="num whitespace-nowrap text-[13px] font-bold">{fmtDate(date)}</span>
            <button type="button" aria-label="Next day" onClick={() => setDate(addDays(date, 1))} className="grid h-6 w-6 place-items-center rounded-md border bg-card hover:bg-accent"><ArrowRight className="h-3.5 w-3.5" /></button>
            {live && <span className="num text-[11px] text-muted-foreground">· Block {nowB + 1}</span>}
          </div>
          <span className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold" style={{ background: useDesk ? "var(--pos-soft)" : "var(--warn-soft)" }}>
            {useDesk ? (deskData ? "Live data" : deskError ? "No data" : "Loading…") : "Sample data"}
          </span>
        </div>
      </div>
      {notice && (
        <div className="flex items-center justify-between rounded-lg border px-3 py-2 text-[12.5px]" style={{ background: "var(--info-soft)" }}>
          {notice}<button type="button" onClick={() => setNotice(null)} className="text-muted-foreground hover:text-foreground">Dismiss</button>
        </div>
      )}

      <div key={key}>
        {view === "sched" && useDesk && !deskData && (
          <Panel title="RTM scheduling">
            <p className="py-6 text-center text-[12.5px] text-muted-foreground">{deskError ?? "Loading the RTM schedule…"}</p>
          </Panel>
        )}
        {view === "sched" && (!useDesk || deskData) && <SchedulingView {...props} desk={deskData} onRun={useDesk ? runScheduling : undefined} />}
        {view === "single" && <SingleBidView {...props} />}
        {view === "singleApp" && <SingleBidView {...props} approval />}
        {view === "block" && <BlockBidView {...props} />}
        {view === "blockApp" && <BlockBidView {...props} approval />}
        {view === "bidStatus" && <BidStatusView {...props} />}
        {view === "subStatus" && <SubmissionStatusView {...props} />}
        {view === "trade" && <TradeStatusView {...props} />}
      </div>
    </div>
  );
}
