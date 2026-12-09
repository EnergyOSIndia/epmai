// Optimization & Scheduling → Intra-day → Exchange → Single bid, for RTM on IEX: the exchange desk's
// "RTM Single Bid" screen. Laid out like the Scheduling tab — a left panel over the first 4 block
// columns, the chart over the other 16 (one bar per column), the bid table under both — then the
// "bid by plant" table.
//
// Data: GET /optimization/rtm-single-bid (proposed quantity = the final gap's surplus / deficit, the sell
// split over plants, the saved bid). "Bid" saves a revision (Pending) with the ticked rows' parameters and the
// unticked plants left out of the split, "Withdraw Bid" withdraws it, "Approve" / "Reject" review it, "Get
// Latest Data" reloads. Download / Upload move the 96 blocks as CSV (same columns both ways). Values without
// an API yet (RLDC, reserved, block bids) show "-". N-1, the forecasted price and the default buffer price come
// from the desk's market-limit upload (GET /optimization/market-limit).
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronLeft, ChevronRight, Loader2, Menu, Upload } from "lucide-react";
import { cv } from "@/components/chart/colors";
import { lg } from "@/theme/legendColors";
import { BLOCKS, blockTime as startTime } from "@/lib/blocks";
import { cn } from "@/lib/utils";
import { fetchRtmSingleBid, reviewRtmSingleBid, saveRtmSingleBid, uploadMarketLimit, withdrawRtmSingleBid, type BidSide, type RtmSingleBid } from "@/data/optimizationApi";

const G = 2;            // RTM: a session is 2 blocks
const SPAN = 10;        // sessions in the window: 20 block columns
const PANEL_COLS = 4;   // block columns under the left panel (the table's label columns)
const AXW = 52;         // each chart Y-axis' width
const NA = "-";

const blockTime = (i: number) => `${startTime(i)}-${i + 1 >= BLOCKS ? "24:00" : startTime(i + 1)}`;

// Per-block bid parameters saved with the bid (API field -> value shown when nothing is saved).
type ParamKey = "forceful_buy" | "min_sell_price" | "must_sell_pct" | "buffer_price";
const PARAM_DEFAULT: Record<ParamKey, number> = { forceful_buy: 0, min_sell_price: 0, must_sell_pct: 0, buffer_price: 40 };
const PARAM_KEYS = Object.keys(PARAM_DEFAULT) as ParamKey[];
const CSV_COLS = ["block", "time", "price_rs_mwh", "bid_mw", ...PARAM_KEYS];

// ── Day data (API) ────────────────────────────────────────────────────────────────────────────
type Plant = { cat: string; px: number; name: string };
type Day = {
  forecast: number[]; supply: number[]; gap: number[]; price: number[];
  /** (N-1) quantum per block from the market limits (0 where none uploaded). */
  n1: number[];
  /** Bid quantity per block: the pending saved bid of this side, else the proposal. */
  bid: number[];
  /** The plants of the bid (costliest first) and each one's share per block. */
  plants: Plant[]; plantBid: number[][];
  /** Saved per-block parameters (defaults when nothing is saved). */
  params: Record<ParamKey, number[]>;
};
const zeros = () => new Array<number>(BLOCKS).fill(0);
// Saved value, else (buffer price) the market limit's, else the default.
const paramsOf = (saved?: Partial<Record<ParamKey, (number | null)[]>> | null, buffer?: (number | null)[]) =>
  Object.fromEntries(PARAM_KEYS.map((k) => [k, Array.from({ length: BLOCKS }, (_, i) =>
    saved?.[k]?.[i] ?? (k === "buffer_price" ? buffer?.[i] : null) ?? PARAM_DEFAULT[k])])) as Record<ParamKey, number[]>;
const EMPTY: Day = { forecast: zeros(), supply: zeros(), gap: zeros(), price: zeros(), n1: zeros(), bid: zeros(), plants: [], plantBid: [], params: paramsOf() };

function toDay(d: RtmSingleBid): Day {
  const saved = d.saved && d.saved.status === "Pending" && d.saved.side === d.side ? d.saved : null;
  const src = saved ? saved.plants : d.plants;
  return {
    forecast: d.demand, supply: d.supply, gap: d.gap, price: d.forecast_price_rs_mwh ?? d.price_rs_mwh,
    n1: Array.from({ length: BLOCKS }, (_, i) => d.market_limit?.n_1[i] ?? 0),
    bid: saved ? saved.qty.map((q) => q ?? 0) : d.proposed,
    plants: src.map((p) => ({ cat: p.category, px: p.rate_rs_mwh, name: p.plant })), plantBid: src.map((p) => p.bid),
    params: paramsOf(saved, d.market_limit?.buffer_price),
  };
}

const istTime = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600_000).toISOString().slice(11, 16);

// ── View ───────────────────────────────────────────────────────────────────────────────────────
export function RtmSingleBidView({ date, nowB, live, notify, onStatus }: {
  date: string; nowB: number; live: boolean; notify: (s: string) => void;
  /** The badge text for the desk's header: Live data / Loading… / No data. */
  onStatus?: (s: string) => void;
}) {
  const groups = BLOCKS / G, nowG = Math.floor(nowB / G);
  // Opens with the chart at the current session (as Scheduling); ‹ › move one session.
  // The window may start 2 sessions before Session 1 (those columns are the table's label columns),
  // so the chart can begin at block 1; another day opens there.
  const MIN = -PANEL_COLS / G;
  const [start, setStart] = useState(() => (live ? Math.max(MIN, Math.min(groups - SPAN, nowG - PANEL_COLS / G)) : MIN));
  const s0 = Math.max(MIN, Math.min(groups - SPAN, start));
  const from = s0 * G + PANEL_COLS, to = (s0 + SPAN) * G; // the 16 blocks under the chart
  const blocks = Array.from({ length: to - from }, (_, k) => from + k);
  const sessions = Array.from({ length: (to - from) / G }, (_, k) => Math.floor(from / G) + k);

  // Bid inputs: edits over the API values (cleared after a save).
  const [qty, setQty] = useState<Record<number, number>>({});
  const [par, setPar] = useState<Partial<Record<ParamKey, Record<number, number>>>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const limitRef = useRef<HTMLInputElement>(null);
  const [sel, setSel] = useState<Record<number, boolean>>({});
  const [rowOn, setRowOn] = useState<Record<string, boolean>>({ bid: true });
  const [plantOn, setPlantOn] = useState<Record<string, boolean>>({});
  const [side, setSide] = useState("Sell");
  const [mode, setMode] = useState("No change");
  const [idf, setIdf] = useState<"Auto" | "Manual">("Manual");

  // API data for this date and side; reloaded after a bid / withdraw and by "Get Latest Data".
  const reqKey = `${date}|${side}`;
  const [api, setApi] = useState<{ key: string; data: RtmSingleBid } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let alive = true;
    const key = `${date}|${side}`;
    onStatus?.("Loading…");
    fetchRtmSingleBid(date, side as BidSide)
      .then((d) => { if (alive) { setApi({ key, data: d }); setFailure(null); onStatus?.("Live data"); } })
      .catch((e: Error) => { if (alive) { setFailure({ key, message: e.message }); onStatus?.("No data"); } });
    return () => { alive = false; };
  }, [date, side, refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const res = api?.key === reqKey ? api.data : null;
  const error = failure?.key === reqKey ? failure.message : null;
  const day = useMemo(() => (res ? toDay(res) : EMPTY), [res]);
  const PLANTS = day.plants;
  const saved = res?.saved ?? null;
  // Biddable blocks: from the backend's first open block (none on a past date).
  const firstOpen = res?.first_open_block ?? null;
  const open = (i: number) => firstOpen != null && i >= firstOpen - 1;
  const bidOf = (i: number) => (open(i) && (sel[i] ?? true) ? qty[i] ?? day.bid[i] : 0);
  const parOf = (k: ParamKey, i: number) => par[k]?.[i] ?? day.params[k][i];
  // A parameter row is sent when ticked; it starts ticked when the saved bid has values in it (buffer always).
  const rowOnOf = (k: ParamKey) => k === "buffer_price" || (rowOn[k] ?? day.params[k].some((v) => v > 0));

  const data = blocks.map((i) => {
    const gap = day.gap[i], bid = bidOf(i);
    return {
      b: String(i + 1), t: blockTime(i), forecast: day.forecast[i], supply: day.supply[i], gap,
      rtmBid: gap > 0 ? Math.min(bid, gap) : 0,
      surplus: gap > 0 ? Math.max(0, gap - bid) : 0,
      deficit: gap < 0 ? gap : 0,
      single: bid, block: 0, reserved: 0,
    };
  });
  const AX = { fontSize: 11, fill: cv("--muted") };
  const dark = "rounded-lg px-4 py-3 text-[13px]";
  const darkStyle = { background: "var(--sidebar)", color: "var(--sidebar-fg)" };
  const head = "border border-white/10 px-1 py-1.5 text-center text-[11px] font-semibold";
  const label = "border border-white/10 px-2 py-2 text-center text-[11px] font-semibold";
  const cell = "num border px-1 py-1.5 text-center text-[11.5px]";
  // block + mx-auto: every input box sits in the middle of its column; the number box's up/down arrows
  // are hidden (they keep space on the right and push the value left), so the value is centred too.
  const inp = "num mx-auto block h-6 w-full max-w-[52px] rounded border bg-card px-1 text-center text-[11px] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";
  const isNow = (i: number) => live && i === nowB;
  const cols = `calc((100% - ${AXW}px) * ${PANEL_COLS / 20} - ${AXW}px) calc((100% - ${AXW}px) * ${(20 - PANEL_COLS) / 20} + ${2 * AXW}px)`;
  const unit = 100 / 20;

  const placeBid = async () => {
    const q: Record<number, number> = {};
    for (let i = 0; i < BLOCKS; i++) { const v = bidOf(i); if (v > 0) q[i + 1] = v; }
    if (!Object.keys(q).length) { notify("No open block has a bid quantity."); return; }
    const bidBlocks = Object.keys(q).map(Number);
    const params = Object.fromEntries(PARAM_KEYS.filter(rowOnOf).map((k) => [k, Object.fromEntries(bidBlocks.map((b) => [b, parOf(k, b - 1)]))]));
    const exclude_plants = PLANTS.filter((p) => plantOn[p.name] === false).map((p) => p.name);
    try {
      const s = await saveRtmSingleBid(date, side as BidSide, { qty: q, ...params, exclude_plants });
      notify(`${side} bid saved: revision ${s.revision}, ${Object.keys(q).length} blocks, pending approval.`);
      setQty({}); setPar({}); setSel({}); setRefresh((n) => n + 1);
    } catch (e) { notify(`Bid failed: ${(e as Error).message}`); }
  };
  const withdraw = async () => {
    try {
      const s = await withdrawRtmSingleBid(date);
      notify(`Revision ${s.revision} withdrawn.`); setRefresh((n) => n + 1);
    } catch (e) { notify(`Withdraw failed: ${(e as Error).message}`); }
  };
  const review = (decision: "Approved" | "Rejected") => async () => {
    try {
      const s = await reviewRtmSingleBid(date, decision);
      notify(`Revision ${s.revision} ${decision.toLowerCase()}.`); setRefresh((n) => n + 1);
    } catch (e) { notify(`${decision === "Approved" ? "Approve" : "Reject"} failed: ${(e as Error).message}`); }
  };
  // CSV of the 96 blocks; Upload reads the same columns back (block + any of bid_mw and the parameters).
  const download = () => {
    const rows = Array.from({ length: BLOCKS }, (_, i) => [i + 1, blockTime(i), day.price[i], bidOf(i), ...PARAM_KEYS.map((k) => parOf(k, i))].join(","));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([[CSV_COLS.join(","), ...rows].join("\n")], { type: "text/csv" }));
    a.download = `rtm-single-bid-${date}-${side}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const upload = async (file: File) => {
    const [header = "", ...lines] = (await file.text()).trim().split(/\r?\n/);
    const col = header.split(",").map((h) => h.trim().toLowerCase());
    const at = (name: string) => col.indexOf(name);
    if (at("block") < 0) { notify("Upload failed: the CSV needs a 'block' column."); return; }
    const nq: Record<number, number> = {}, np: Partial<Record<ParamKey, Record<number, number>>> = {};
    let n = 0;
    for (const line of lines) {
      const v = line.split(",").map((x) => Number(x.trim()));
      const i = v[at("block")] - 1;
      if (!(i >= 0 && i < BLOCKS)) continue;
      const read = (name: string) => (at(name) >= 0 && Number.isFinite(v[at(name)]) ? v[at(name)] : undefined);
      const b = read("bid_mw");
      if (b !== undefined) nq[i] = b;
      for (const k of PARAM_KEYS) { const x = read(k); if (x !== undefined) (np[k] ??= {})[i] = x; }
      n++;
    }
    setQty((q) => ({ ...q, ...nq }));
    setPar((p) => Object.fromEntries(PARAM_KEYS.map((k) => [k, { ...p[k], ...np[k] }])));
    setSel((s) => ({ ...s, ...Object.fromEntries(Object.keys(nq).map((i) => [i, true])) }));
    notify(`Uploaded ${n} blocks from ${file.name}. Review and press Bid to save.`);
  };
  const actions: Record<string, () => void> = {
    Bid: placeBid, "Withdraw Bid": withdraw, "Get Latest Data": () => setRefresh((n) => n + 1),
    Approve: review("Approved"), Reject: review("Rejected"), Download: download,
  };
  const btn = (label: string, color: string, outline = false) => (
    <button key={label} type="button" onClick={actions[label] ?? (() => notify(`${label} will be connected to the API.`))}
      className="h-8 w-full rounded-md text-[12.5px] font-medium shadow-sm transition-opacity hover:opacity-90"
      style={outline ? { border: `1px solid ${color}`, color } : { background: color, color: "#fff" }}>{label}</button>
  );
  const check = (on: boolean, onChange: (v: boolean) => void, disabled = false) => (
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
  );
  const inputRow = (key: ParamKey, name: string, tone?: string, toggle = true) => (
    <tr key={key}>
      <td colSpan={toggle ? 3 : 4} className={label} style={darkStyle}>{name}</td>
      {toggle && <td className={cn(label, "px-0")} style={darkStyle}>{check(rowOnOf(key), (v) => setRowOn((r) => ({ ...r, [key]: v })))}</td>}
      {blocks.map((i) => (
        <td key={i} className={cn(cell, isNow(i) && "bg-[color:var(--pos-soft)]")}>
          <input type="number" aria-label={`${name} block ${i + 1}`} value={parOf(key, i)} disabled={!open(i) || !rowOnOf(key)}
            onChange={(e) => setPar((p) => ({ ...p, [key]: { ...p[key], [i]: Number(e.target.value) } }))} className={cn(inp, tone, "disabled:opacity-50")} />
        </td>
      ))}
    </tr>
  );
  const valueRow = (name: string, value: (i: number) => ReactNode, style?: React.CSSProperties, className?: string) => (
    <tr key={name} className={className} style={style}>
      <td colSpan={4} className={label} style={style ?? darkStyle}>{name}</td>
      {blocks.map((i) => <td key={i} className={cn(cell, !style && isNow(i) && "bg-[color:var(--pos-soft)]")}>{value(i)}</td>)}
    </tr>
  );

  // Table 2: the plants with a bid in the window.
  const bidPlants = PLANTS.map((p, k) => ({ ...p, k })).filter((p) => blocks.some((i) => open(i) && day.plantBid[p.k][i] > 0));

  // While the API answers (or if it fails) the screen stays in place, blurred, with one message over it
  // instead of an extra notice row above it.
  return (
    <div className="relative">
    <div className={cn("flex flex-col gap-3", !res && "pointer-events-none select-none blur-[3px]")} aria-busy={!res && !error}>
      <div className="overflow-x-auto rounded-xl border bg-card p-3">
        <div className="min-w-[1180px]">
          <div className="grid" style={{ gridTemplateColumns: cols }}>
            {/* Left panel */}
            <div className="flex min-w-0 flex-col gap-2.5 pr-3">
              <div className={dark} style={darkStyle}>
                <div className="font-semibold">RLDC</div>
                <div className="num mt-1 text-[15px]">{NA}</div>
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
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex h-8 items-center justify-center gap-1 rounded-md border text-[12px] hover:bg-accent"><Upload className="h-3.5 w-3.5" />Upload</button>
                <input ref={fileRef} type="file" accept=".csv,text/csv" aria-label="Upload bid CSV" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
                {btn("Download", cv("--c-ipp"))}
              </div>
              <button type="button" onClick={() => limitRef.current?.click()} className="inline-flex h-8 items-center justify-center gap-1 rounded-md border text-[12px] hover:bg-accent"><Upload className="h-3.5 w-3.5" />Upload Market Limits</button>
              <input ref={limitRef} type="file" accept=".csv,text/csv" aria-label="Upload market limit CSV" className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) uploadMarketLimit(f)
                    .then((r) => { notify(`Market limits uploaded: ${r.total_inserted} rows.`); setRefresh((n) => n + 1); })
                    .catch((err: Error) => notify(`Market limit upload failed: ${err.message}`));
                }} />
              {btn("Get Latest Data", cv("--c-isgs"))}
              <div className="grid grid-cols-2 gap-2">
                <select aria-label="Bid side" value={side} onChange={(e) => setSide(e.target.value)} className="h-8 rounded-md border bg-card px-2 text-[12px]"><option>Sell</option><option>Buy</option></select>
                <select aria-label="Bid mode" value={mode} onChange={(e) => setMode(e.target.value)} className="h-8 rounded-md border bg-card px-2 text-[12px]"><option>No change</option><option>Change</option></select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {btn("Bid", cv("--c-isgs"))}
                {btn("Withdraw Bid", cv("--neg"))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {btn("Approve", cv("--pos"))}
                {btn("Reject", cv("--neg"), true)}
              </div>
            </div>

            {/* Chart: 16 blocks, each bar over its table column */}
            <div className="flex min-w-0 flex-col">
              <div className="flex items-center justify-between">
                <button type="button" aria-label="Earlier" onClick={() => setStart(Math.max(MIN, s0 - 1))} disabled={s0 <= MIN} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent disabled:opacity-30"><ChevronLeft className="h-5 w-5" /></button>
                <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
                  {([["Forecast", lg("deskForecast"), "dash"], ["Supply", lg("totalSupply"), "line"], ["Surplus", lg("surplus"), "dot"], ["Single Bid Qty", lg("singleBidQty"), "dot"], ["Block Bid Qty", lg("blockBidQty"), "dot"], ["Reserved", lg("reserved"), "dot"], ["Deficit", lg("deficit"), "dot"], ["RTM-Bid", lg("rtmBid"), "dot"]] as const).map(([n, c, k]) => (
                    <span key={n} className="inline-flex items-center gap-1.5">
                      {k === "dot" ? <i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} /> : <i className="inline-block w-4" style={{ borderTop: `2px ${k === "dash" ? "dashed" : "solid"} ${c}` }} />}{n}
                    </span>
                  ))}
                </div>
                <div className="flex items-center">
                  <button type="button" aria-label="Later" onClick={() => setStart(Math.min(groups - SPAN, s0 + 1))} disabled={s0 + SPAN >= groups} className="grid h-8 w-8 place-items-center rounded-md hover:bg-accent disabled:opacity-30"><ChevronRight className="h-5 w-5" /></button>
                  <button type="button" aria-label="Chart menu" onClick={() => notify("Chart export will be added.")} className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent"><Menu className="h-4 w-4" /></button>
                </div>
              </div>
              <div className="h-[340px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={data} margin={{ top: 8, right: 0, bottom: 4, left: 0 }} barCategoryGap={0}>
                    <CartesianGrid stroke={cv("--muted")} strokeOpacity={0.15} vertical={false} />
                    <XAxis dataKey="b" hide />
                    {/* A second (hidden) x-axis over the same blocks, so the RTM-Bid bar overlays the surplus bar instead of sitting beside it */}
                    <XAxis xAxisId="bid" dataKey="b" hide />
                    <YAxis yAxisId="gap" width={AXW} tick={AX} tickLine={false} axisLine={false} label={{ value: "Gap (MW)", angle: -90, position: "insideLeft", style: { ...AX, textAnchor: "middle" } }} />
                    <YAxis yAxisId="mw" width={AXW} orientation="right" tick={AX} tickLine={false} axisLine={false} domain={["dataMin - 200", "dataMax + 200"]} tickFormatter={(v: number) => String(Math.round(v))}
                      label={{ value: "Demand (MW)", angle: 90, position: "insideRight", style: { ...AX, textAnchor: "middle" } }} />
                    <Tooltip content={({ active, payload }) => {
                      const p = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
                      if (!p) return null;
                      const [a, b] = p.t.split("-");
                      const fx = (v: number | null) => (v == null ? NA : v.toFixed(2));
                      const rows: [string, string, string][] = [
                        ["Forecast", lg("deskForecast"), fx(p.forecast)], ["Supply", lg("totalSupply"), fx(p.supply)],
                        ["Surplus", lg("surplus"), p.gap == null ? NA : fx(p.gap > 0 ? p.gap : 0)], ["Deficit", lg("deficit"), p.gap == null ? NA : fx(p.gap < 0 ? p.gap : 0)],
                        ["Single Bid Qty", lg("singleBidQty"), fx(p.single)], ["Block Bid Qty", lg("blockBidQty"), fx(p.block)],
                        ["Reserved", lg("reserved"), fx(p.reserved)], ["RTM-Bid", lg("rtmBid"), fx(p.rtmBid)],
                      ];
                      return (
                        <div className="rounded-lg border bg-card px-3 py-2 text-[12px] shadow-md">
                          <div className="mb-1 font-semibold">Block {p.b} ({a} to {b})</div>
                          {rows.map(([n, c, v]) => (
                            <div key={n} className="flex items-center gap-1.5"><i className="inline-block h-2 w-2 rounded-full" style={{ background: c }} /><span>{n}:</span><b className="num">{v}</b></div>
                          ))}
                        </div>
                      );
                    }} />
                    <ReferenceLine yAxisId="gap" y={0} stroke={cv("--neg")} strokeWidth={1} />
                    {/* Surplus (green, full gap) and deficit (red), the whole column wide */}
                    <Bar yAxisId="gap" dataKey="surplus" stackId="g" fill={lg("surplus")} fillOpacity={0.3} stroke={lg("surplus")} strokeOpacity={0.6} isAnimationActive={false} />
                    <Bar yAxisId="gap" dataKey="deficit" stackId="g" isAnimationActive={false}>
                      {data.map((x) => <Cell key={x.b} fill={lg("deficit")} fillOpacity={0.3} stroke={lg("deficit")} />)}
                    </Bar>
                    {/* RTM-Bid (dark green, labelled in white) over the bottom of the surplus, a little narrower than it (70% of the column) */}
                    <Bar xAxisId="bid" yAxisId="gap" dataKey="rtmBid" fill={lg("rtmBid")} fillOpacity={0.85} stroke={lg("rtmBid")} isAnimationActive={false}
                      shape={(p: { x?: number; y?: number; width?: number; height?: number }) => {
                        const w = p.width ?? 0, h = p.height ?? 0;
                        if (!w || !h) return <g />;
                        return <rect x={(p.x ?? 0) + w * 0.15} y={p.y} width={w * 0.7} height={h} fill={lg("rtmBid")} fillOpacity={0.85} stroke={lg("rtmBid")} />;
                      }}>
                      <LabelList dataKey="rtmBid" position="center" formatter={(v: unknown) => (Number(v) > 0 ? Number(v).toFixed(2) : "")} style={{ fontSize: 9, fill: "#fff" }} />
                    </Bar>
                    <Line yAxisId="mw" dataKey="forecast" stroke={lg("deskForecast")} strokeDasharray="5 4" dot={false} strokeWidth={1.4} isAnimationActive={false} connectNulls={false} />
                    <Line yAxisId="mw" dataKey="supply" stroke={lg("totalSupply")} dot={false} strokeWidth={1.6} isAnimationActive={false} connectNulls={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Table 1: bid inputs and plants; label columns under the left panel, block columns under the bars */}
          <div className="mt-3" style={{ marginRight: AXW }}>
            <table className="w-full table-fixed border-collapse">
              <colgroup>
                <col style={{ width: `${unit}%` }} /><col style={{ width: `${unit * 0.9}%` }} /><col style={{ width: `${unit * 1.6}%` }} /><col style={{ width: `${unit * 0.5}%` }} />
                {blocks.map((i) => <col key={i} style={{ width: `${unit}%` }} />)}
              </colgroup>
              <thead style={darkStyle}>
                <tr>
                  <th colSpan={4} className={head}>Sessions</th>
                  {sessions.map((s) => {
                    const cur = live && s === nowG;
                    return <th key={s} colSpan={G} className={head} style={cur ? { background: "var(--info-soft)", color: cv("--c-isgs") } : undefined}>Session {s + 1}</th>;
                  })}
                </tr>
                <tr>
                  <th className={head}>Central / State</th>
                  <th className={head}>PX Price (Rs/MWh)</th>
                  <th className={head}>Plant Name</th>
                  <th className={head}>{check(PLANTS.every((p) => plantOn[p.name] ?? true), (v) => setPlantOn(Object.fromEntries(PLANTS.map((p) => [p.name, v]))))}</th>
                  {blocks.map((i) => {
                    const [a, b] = blockTime(i).split("-");
                    return (
                      <th key={i} className={head} style={isNow(i) ? { background: "var(--pos-soft)", color: "hsl(var(--foreground))" } : undefined}>
                        <span className="inline-block w-full max-w-[40px] rounded px-1 text-[10.5px] font-bold text-white" style={{ background: live && i < nowB ? cv("--c-isgs") : cv("--demand") }}>{i + 1}</span>
                        <div className="num mt-0.5">{a}</div><div className="leading-none">-</div><div className="num">{b}</div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {/* Bid volume: checkbox + quantity per block */}
                <tr className="bg-[color:var(--pos-soft)]">
                  <td colSpan={3} className={label} style={darkStyle}>Bid Volume →</td>
                  <td className={cn(label, "px-0")} style={darkStyle}>{check(!!rowOn.bid, (v) => setRowOn((r) => ({ ...r, bid: v })))}</td>
                  {blocks.map((i) => (
                    <td key={i} className={cn(cell, "font-semibold text-[color:var(--ch-pos)]")}>
                      <div className="flex flex-col items-center gap-0.5">
                        {check(open(i) && (sel[i] ?? true), (v) => setSel((s) => ({ ...s, [i]: v })), !open(i))}
                        <input type="number" aria-label={`Bid volume block ${i + 1}`} disabled={!open(i)} value={open(i) ? qty[i] ?? day.bid[i] : 0}
                          onChange={(e) => setQty((q) => ({ ...q, [i]: Number(e.target.value) }))} className={cn(inp, "disabled:opacity-50")} />
                      </div>
                    </td>
                  ))}
                </tr>
                {inputRow("forceful_buy", "Forceful Buy →")}
                {inputRow("min_sell_price", "Set Min Sell Price →", "text-[color:var(--ch-neg)]")}
                {inputRow("must_sell_pct", "Must Sell Percent →")}
                {valueRow("(N-1) Quantum →", (i) => day.n1[i])}
                {valueRow("RTM Forecasted Price (Rs/MWh) →", (i) => day.price[i], { background: cv("--c-isgs"), color: "#fff" }, "font-medium")}
                {inputRow("buffer_price", "Buffer Price →", undefined, false)}
                {valueRow("Reserved For →", () => "0.0")}
                {valueRow("Block Bid Volume (MW) →", () => "0.0")}
                {/* Plants: their share of the bid; green when the price clears the plant's PX price, red otherwise */}
                {PLANTS.map((p, k) => (
                  <tr key={p.name} className="hover:bg-accent/40">
                    <td className={cn(cell, "font-sans")}>{p.cat}</td>
                    <td className={cell}>{p.px}</td>
                    <td className="border px-1 py-1.5 text-center text-[11.5px]">{p.name}</td>
                    <td className="border text-center">{check(plantOn[p.name] ?? true, (v) => setPlantOn((s) => ({ ...s, [p.name]: v })))}</td>
                    {blocks.map((i) => {
                      const v = open(i) ? day.plantBid[k][i] : 0;
                      return <td key={i} className={cn(cell, v > 0 && (day.price[i] >= p.px ? "text-[color:var(--ch-pos)]" : "text-[color:var(--ch-neg)]"), v === 0 && "text-muted-foreground", isNow(i) && "bg-[color:var(--pos-soft)]")}>{v > 0 ? v.toFixed(1) : 0}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Table 2: bid volume and price by plant per block, with the exchange split and approval trail */}
      <div className="overflow-x-auto rounded-xl border bg-card p-3">
        <table className="min-w-full border-collapse">
          <thead style={darkStyle}>
            <tr>
              <th rowSpan={2} className={head}>Plant Name</th>
              <th rowSpan={2} className={head}>Category</th>
              <th rowSpan={2} className={head}>PX Price (Rs/MWh)</th>
              {blocks.map((i) => <th key={i} colSpan={2} className={cn(head, "whitespace-nowrap")}>{blockTime(i)}</th>)}
            </tr>
            <tr>{blocks.map((i) => <Fragment key={i}><th className={cn(head, "whitespace-nowrap")}>Bid Volume</th><th className={cn(head, "whitespace-nowrap")}>Bid Price</th></Fragment>)}</tr>
          </thead>
          <tbody>
            <tr className="font-semibold">
              <td colSpan={3} className="border px-2 py-1.5 text-center text-[12px]">Total Bid Volume →</td>
              {blocks.map((i) => <Fragment key={i}><td className={cell}>{bidOf(i).toFixed(1)}</td><td className={cell}>{NA}</td></Fragment>)}
            </tr>
            {bidPlants.map((p) => (
              <tr key={p.name}>
                <td className="border px-2 py-1.5 text-center text-[12px]">{p.name}</td>
                <td className="border px-2 py-1.5 text-center text-[12px]">{p.cat}</td>
                <td className={cell}>{p.px}</td>
                {blocks.map((i) => {
                  const v = open(i) ? day.plantBid[p.k][i] : 0;
                  return <Fragment key={i}><td className={cn(cell, v > 0 && "font-semibold text-[color:var(--ch-pos)]")}>{v.toFixed(1)}</td><td className={cell}>{v > 0 ? p.px : NA}</td></Fragment>;
                })}
              </tr>
            ))}
            {([
              ["Exchange Split:", () => saved?.exchange_split ?? NA, undefined],
              ["Revision No", () => (saved ? String(saved.revision) : NA), { background: "var(--neg-soft)", color: cv("--neg") }],
              ["Prepared By", () => saved?.prepared_by ?? NA, undefined],
              ["Prepared At", () => (saved ? istTime(saved.prepared_at) : NA), undefined],
              ["Approved/Rejected By", () => saved?.reviewed_by ?? NA, undefined],
              ["Approved/Rejected Time", () => (saved?.reviewed_at ? istTime(saved.reviewed_at) : NA), undefined],
            ] as [string, () => string, React.CSSProperties | undefined][]).map(([n, f, st]) => (
              <tr key={n}>
                <td colSpan={3} className="border px-2 py-1.5 text-center text-[12px] font-medium" style={n === "Revision No" ? { background: "var(--warn-soft)" } : undefined}>{n}</td>
                {blocks.map((i) => <td key={i} colSpan={2} className={cn(cell, "font-sans")} style={st}>{f()}</td>)}
              </tr>
            ))}
            <tr>
              <td colSpan={3} className="border px-2 py-1.5 text-center text-[12px] font-medium">Status</td>
              {blocks.map((i) => (
                <td key={i} colSpan={2} className="border px-1 py-1.5 text-center">
                  {saved?.qty[i] != null ? (
                    <span className="inline-block whitespace-nowrap rounded px-2 py-0.5 text-[10.5px] font-medium text-white" style={{ background: cv(({ Pending: "--c-hydro", Approved: "--pos", Rejected: "--neg" } as Record<string, string>)[saved.status] ?? "--muted") }}>
                      {saved.status}
                    </span>
                  ) : NA}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    {!res && (
      <div className="absolute inset-0 z-20 flex items-start justify-center rounded-xl bg-background/40 pt-40">
        <div className="flex items-center gap-2 rounded-lg border bg-card px-4 py-3 text-[13px] font-medium shadow-lg"
          style={error ? { background: "var(--neg-soft)" } : undefined}>
          {!error && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          {error ? `Could not load the RTM single bid: ${error}` : "Loading the RTM single bid…"}
        </div>
      </div>
    )}
    </div>
  );
}
