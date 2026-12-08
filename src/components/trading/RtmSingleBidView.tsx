// Optimization & Scheduling → Intra-day → Exchange → Single bid, for RTM on IEX: the exchange desk's
// "RTM Single Bid" screen. Laid out like the Scheduling tab — a left panel over the first 4 block
// columns, the chart over the other 16 (one bar per column), the bid table under both — then the
// "bid by plant" table.
//
// Data: GET /optimization/rtm-single-bid (demand, supply, gap, price, proposed bid, plant split, saved
// bid). "Bid" saves through POST /optimization/rtm-single-bid, "Withdraw Bid" through
// POST …/withdraw. Only API data is shown: anything the API has no value for shows "-".
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronLeft, ChevronRight, Menu, Upload } from "lucide-react";
import { cv } from "@/components/chart/colors";
import { lg } from "@/theme/legendColors";
import { BLOCKS, blockTime as startTime } from "@/lib/blocks";
import { cn } from "@/lib/utils";
import { fetchRtmSingleBid, saveRtmSingleBid, withdrawRtmSingleBid, type RtmSingleBid } from "@/data/optimizationApi";

const G = 2;            // RTM: a session is 2 blocks
const SPAN = 10;        // sessions in the window: 20 block columns
const PANEL_COLS = 4;   // block columns under the left panel (the table's label columns)
const AXW = 52;         // each chart Y-axis' width
const NA = "-";

const blockTime = (i: number) => `${startTime(i)}-${i + 1 >= BLOCKS ? "24:00" : startTime(i + 1)}`;
const num = (v: unknown): number | null => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const f1 = (v: number | null | undefined) => (v == null ? NA : v === 0 ? "0" : v.toFixed(1));
/** A field of the saved bid (its shape is not documented): the first of these keys it has, else "-". */
const savedField = (saved: Record<string, unknown> | null | undefined, ...keys: string[]) => {
  for (const k of keys) { const v = saved?.[k]; if (v != null && v !== "") return String(v); }
  return NA;
};

type Side = "Sell" | "Buy";

export function RtmSingleBidView({ date, nowB, live, notify, onStatus }: {
  date: string; nowB: number; live: boolean; notify: (s: string) => void;
  /** The badge text for the desk's header: Live data / Loading… / No data. */
  onStatus?: (s: string) => void;
}) {
  const [side, setSide] = useState<Side>("Sell");
  const [refresh, setRefresh] = useState(0);
  const [api, setApi] = useState<{ key: string; data: RtmSingleBid } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const key = `${date}|${side}|${refresh}`;
  useEffect(() => {
    let alive = true;
    onStatus?.("Loading…");
    fetchRtmSingleBid(date, side)
      .then((d) => { if (alive) { setApi({ key, data: d }); setFailure(null); onStatus?.("Live data"); } })
      .catch((e: Error) => { if (alive) { setFailure({ key, message: e.message }); onStatus?.("No data"); } });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = api?.key === key ? api.data : api?.data.ts_date === date && api.data.side === side ? api.data : null;
  const error = failure?.key === key ? failure.message : null;

  const groups = BLOCKS / G, nowG = Math.floor(nowB / G);
  // Opens with the chart at the current session (as Scheduling); ‹ › move one session. The window may
  // start 2 sessions before Session 1 (those columns are the table's label columns), so the chart can
  // begin at block 1; another day opens there.
  const MIN = -PANEL_COLS / G;
  const [start, setStart] = useState(() => (live ? Math.max(MIN, Math.min(groups - SPAN, nowG - PANEL_COLS / G)) : MIN));
  const s0 = Math.max(MIN, Math.min(groups - SPAN, start));
  const from = s0 * G + PANEL_COLS, to = (s0 + SPAN) * G; // the 16 blocks under the chart
  const blocks = Array.from({ length: to - from }, (_, k) => from + k);
  const sessions = Array.from({ length: (to - from) / G }, (_, k) => Math.floor(from / G) + k);
  // Biddable blocks: from the API's first open block (1-based) on.
  const open = (i: number) => d != null && i + 1 >= d.first_open_block;

  // Bid Volume: the saved bid's quantity if the API has one, else the scheduler's proposal; editable.
  const savedQty = (d?.saved?.qty ?? null) as Record<string, unknown> | null;
  const [qty, setQty] = useState<Record<number, number>>({});
  const [sel, setSel] = useState<Record<number, boolean>>({});
  useEffect(() => { setQty({}); setSel({}); }, [key]);
  const apiBid = (i: number): number | null => num(savedQty?.[String(i + 1)]) ?? num(d?.proposed[i]);
  const bidVal = (i: number): number | null => qty[i] ?? apiBid(i);
  const ticked = (i: number) => open(i) && (sel[i] ?? true);
  const bidOf = (i: number): number | null => (ticked(i) ? bidVal(i) : open(i) ? 0 : apiBid(i));

  const data = blocks.map((i) => {
    const gap = num(d?.gap[i]), bid = bidOf(i) ?? 0;
    return {
      b: String(i + 1), t: blockTime(i), forecast: num(d?.demand[i]), supply: num(d?.supply[i]), gap,
      rtmBid: gap != null && gap > 0 ? Math.min(bid, gap) : 0,
      surplus: gap != null && gap > 0 ? gap : 0,
      deficit: gap != null && gap < 0 ? gap : 0,
      single: num(savedQty?.[String(i + 1)]), proposed: num(d?.proposed[i]),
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

  // ── Actions ──
  const [busy, setBusy] = useState(false);
  const bid = async () => {
    if (!d) return;
    const q: Record<string, number> = {};
    for (let i = 0; i < BLOCKS; i++) if (ticked(i)) { const v = bidVal(i); if (v != null && v > 0) q[String(i + 1)] = v; }
    const n = Object.keys(q).length, mw = Object.values(q).reduce((s, v) => s + v, 0);
    if (!n) { notify("No ticked block has a bid quantity to save."); return; }
    if (!window.confirm(`Save a ${side} single bid for ${date}: ${n} blocks, ${mw.toFixed(1)} MW in total? It is saved as a new revision with status Pending.`)) return;
    setBusy(true);
    try { await saveRtmSingleBid(date, side, q); notify(`${side} single bid saved for ${date}: ${n} blocks (status Pending).`); setRefresh((r) => r + 1); }
    catch (e) { notify(`Saving the bid failed: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  const withdraw = async () => {
    if (!window.confirm(`Withdraw the latest Pending single bid of ${date}?`)) return;
    setBusy(true);
    try { await withdrawRtmSingleBid(date); notify(`The latest Pending single bid of ${date} was withdrawn.`); setRefresh((r) => r + 1); }
    catch (e) { notify(`Withdrawing the bid failed: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  const btn = (text: string, color: string, onClick?: () => void, disabled = false) => (
    <button key={text} type="button" disabled={disabled} onClick={onClick ?? (() => notify(`${text} will be connected to the API.`))}
      className="h-8 w-full rounded-md text-[12.5px] font-medium text-white shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50" style={{ background: color }}>{text}</button>
  );
  const check = (on: boolean, onChange: (v: boolean) => void, disabled = false) => (
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
  );
  /** A row the API has no field for: its label, then "-" in every block. */
  const naRow = (name: string) => (
    <tr key={name}>
      <td colSpan={4} className={label} style={darkStyle}>{name}</td>
      {blocks.map((i) => <td key={i} className={cn(cell, "text-muted-foreground", isNow(i) && "bg-[color:var(--pos-soft)]")}>{NA}</td>)}
    </tr>
  );
  const valueRow = (name: string, value: (i: number) => ReactNode, style?: React.CSSProperties, className?: string) => (
    <tr key={name} className={className} style={style}>
      <td colSpan={4} className={label} style={style ?? darkStyle}>{name}</td>
      {blocks.map((i) => <td key={i} className={cn(cell, !style && isNow(i) && "bg-[color:var(--pos-soft)]")}>{value(i)}</td>)}
    </tr>
  );

  const plants = d?.plants ?? [];
  // Table 2: the plants with a bid in the window.
  const bidPlants = plants.filter((p) => blocks.some((i) => (num(p.bid[i]) ?? 0) > 0));

  if (!d) {
    return (
      <div className="rounded-xl border bg-card p-6 text-center text-[12.5px] text-muted-foreground">
        {error ? `Could not load the RTM single bid: ${error}` : "Loading the RTM single bid…"}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-xl border bg-card p-3">
        <div className="min-w-[1180px]">
          <div className="grid" style={{ gridTemplateColumns: cols }}>
            {/* Left panel */}
            <div className="flex min-w-0 flex-col gap-2.5 pr-3">
              <div className={dark} style={darkStyle}>
                {/* No API for RLDC SG / DC yet */}
                <div className="font-semibold">RLDC</div>
                <div className="num mt-1 text-[15px]">{NA}(SG) / {NA}(DC)</div>
              </div>
              <div className={cn(dark, "text-center")} style={darkStyle}>
                {/* No API for the IDF switch yet: nothing picked, active "-" */}
                <div className="font-semibold">IDF Forecast Switch</div>
                <div className="mt-2 inline-flex w-full rounded-md bg-white/90 p-0.5">
                  {(["Auto", "Manual"] as const).map((m) => (
                    <button key={m} type="button" onClick={() => notify("The IDF forecast switch has no API yet.")} className="flex-1 rounded py-1 text-[12px] font-medium text-slate-500">{m}</button>
                  ))}
                </div>
                <div className="mt-1.5 text-right text-[11px]">Active in system: <b>{NA}</b></div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => notify("Upload will be connected to the API.")} className="inline-flex h-8 items-center justify-center gap-1 rounded-md border text-[12px] hover:bg-accent"><Upload className="h-3.5 w-3.5" />Upload</button>
                {btn("Download", cv("--c-ipp"))}
              </div>
              {btn("Get Latest Data", cv("--c-isgs"), () => setRefresh((r) => r + 1), busy)}
              <div className="grid grid-cols-2 gap-2">
                <select aria-label="Bid side" value={side} onChange={(e) => setSide(e.target.value as Side)} className="h-8 rounded-md border bg-card px-2 text-[12px]"><option>Sell</option><option>Buy</option></select>
                <select aria-label="Bid mode" value={NA} disabled className="h-8 rounded-md border bg-card px-2 text-[12px] disabled:opacity-60"><option>{NA}</option></select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {btn("Bid", cv("--c-isgs"), bid, busy)}
                {btn("Withdraw Bid", cv("--neg"), withdraw, busy)}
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
                        ["Single Bid Qty", lg("singleBidQty"), fx(p.single)], ["Block Bid Qty", lg("blockBidQty"), NA],
                        ["Reserved", lg("reserved"), NA], ["RTM-Bid", lg("rtmBid"), fx(p.proposed)],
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
                  <th className={head}>{NA}</th>
                  {blocks.map((i) => {
                    const [a, b] = blockTime(i).split("-");
                    return (
                      <th key={i} className={head} style={isNow(i) ? { background: "var(--pos-soft)", color: "hsl(var(--foreground))" } : undefined}>
                        <span className="inline-block w-full max-w-[40px] rounded px-1 text-[10.5px] font-bold text-white" style={{ background: !open(i) ? cv("--c-isgs") : cv("--demand") }}>{i + 1}</span>
                        <div className="num mt-0.5">{a}</div><div className="leading-none">-</div><div className="num">{b}</div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {/* Bid volume (API: the saved bid, else the proposal): checkbox + quantity per block; blocks before the first open one are locked */}
                <tr className="bg-[color:var(--pos-soft)]">
                  <td colSpan={3} className={label} style={darkStyle}>Bid Volume →</td>
                  <td className={cn(label, "px-0")} style={darkStyle}>
                    {check(blocks.filter(open).every((i) => sel[i] ?? true), (v) => setSel((s) => ({ ...s, ...Object.fromEntries(blocks.filter(open).map((i) => [i, v])) })))}
                  </td>
                  {blocks.map((i) => (
                    <td key={i} className={cn(cell, "font-semibold text-[color:var(--ch-pos)]")}>
                      <div className="flex flex-col items-center gap-0.5">
                        {check(ticked(i), (v) => setSel((s) => ({ ...s, [i]: v })), !open(i))}
                        <input type="number" aria-label={`Bid volume block ${i + 1}`} disabled={!open(i)} value={bidVal(i) ?? ""} placeholder={NA}
                          onChange={(e) => setQty((q) => ({ ...q, [i]: Number(e.target.value) }))} className={cn(inp, "disabled:opacity-50")} />
                      </div>
                    </td>
                  ))}
                </tr>
                {naRow("Forceful Buy →")}
                {naRow("Set Min Sell Price →")}
                {naRow("Must Sell Percent →")}
                {naRow("(N-1) Quantum →")}
                {valueRow("RTM Forecasted Price (Rs/MWh) →", (i) => (num(d.price_rs_mwh[i]) == null ? NA : Math.round(d.price_rs_mwh[i])), { background: cv("--c-isgs"), color: "#fff" }, "font-medium")}
                {naRow("Buffer Price →")}
                {naRow("Reserved For →")}
                {naRow("Block Bid Volume (MW) →")}
                {/* Plants (API plant split): green when the price clears the plant's PX price, red otherwise */}
                {plants.length === 0 && (
                  <tr><td colSpan={4 + blocks.length} className="border px-2 py-3 text-center text-[12px] text-muted-foreground">No plant split from the API for {side}.</td></tr>
                )}
                {plants.map((p) => (
                  <tr key={p.plant} className="hover:bg-accent/40">
                    <td className={cn(cell, "font-sans")}>{p.category || NA}</td>
                    <td className={cell}>{p.rate_rs_mwh ?? NA}</td>
                    <td className="border px-1 py-1.5 text-center text-[11.5px]">{p.plant || NA}</td>
                    <td className="border text-center text-[11.5px] text-muted-foreground">{NA}</td>
                    {blocks.map((i) => {
                      const v = num(p.bid[i]), price = num(d.price_rs_mwh[i]);
                      return <td key={i} className={cn(cell, v != null && v > 0 && price != null && (price >= p.rate_rs_mwh ? "text-[color:var(--ch-pos)]" : "text-[color:var(--ch-neg)]"), (v == null || v === 0) && "text-muted-foreground", isNow(i) && "bg-[color:var(--pos-soft)]")}>{f1(v)}</td>;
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
              {blocks.map((i) => <Fragment key={i}><td className={cell}>{f1(bidOf(i))}</td><td className={cn(cell, "text-muted-foreground")}>{NA}</td></Fragment>)}
            </tr>
            {bidPlants.map((p) => (
              <tr key={p.plant}>
                <td className="border px-2 py-1.5 text-center text-[12px]">{p.plant || NA}</td>
                <td className="border px-2 py-1.5 text-center text-[12px]">{p.category || NA}</td>
                <td className={cell}>{p.rate_rs_mwh ?? NA}</td>
                {blocks.map((i) => {
                  const v = num(p.bid[i]);
                  return <Fragment key={i}><td className={cn(cell, v != null && v > 0 && "font-semibold text-[color:var(--ch-pos)]")}>{f1(v)}</td><td className={cn(cell, "text-muted-foreground")}>{NA}</td></Fragment>;
                })}
              </tr>
            ))}
            {/* The saved bid's trail when the API has one; "-" for anything it does not send */}
            {([
              ["Exchange Split:", NA],
              ["Revision No", savedField(d.saved, "revision", "revision_no", "rev")],
              ["Prepared By", savedField(d.saved, "prepared_by", "created_by")],
              ["Prepared At", savedField(d.saved, "prepared_at", "created_at")],
              ["Approved/Rejected By", savedField(d.saved, "approved_by", "rejected_by")],
              ["Approved/Rejected Time", savedField(d.saved, "approved_at", "rejected_at")],
              ["Status", savedField(d.saved, "status")],
            ] as [string, string][]).map(([n, v]) => (
              <tr key={n}>
                <td colSpan={3} className="border px-2 py-1.5 text-center text-[12px] font-medium" style={n === "Revision No" ? { background: "var(--warn-soft)" } : undefined}>{n}</td>
                {blocks.map((i) => <td key={i} colSpan={2} className={cn(cell, "font-sans", v === NA && "text-muted-foreground")}>{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
