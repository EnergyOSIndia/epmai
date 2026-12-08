// Optimization & Scheduling → Intra-day → Exchange → Single bid, for RTM on IEX: the exchange desk's
// "RTM Single Bid" screen. Laid out like the Scheduling tab — a left panel over the first 4 block
// columns, the chart over the other 16 (one bar per column), the bid table under both — then the
// "bid by plant" table.
//
// PROXY DATA: there is no single-bid API yet, so every number comes from `proxyDay` (deterministic per
// date). Replace it with the API's data when it exists; the buttons only show a notice until then.
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronLeft, ChevronRight, Menu, Upload } from "lucide-react";
import { cv } from "@/components/chart/colors";
import { lg } from "@/theme/legendColors";
import { BLOCKS, blockTime as startTime } from "@/lib/blocks";
import { cn } from "@/lib/utils";

const G = 2;            // RTM: a session is 2 blocks
const SPAN = 10;        // sessions in the window: 20 block columns
const PANEL_COLS = 4;   // block columns under the left panel (the table's label columns)
const AXW = 52;         // each chart Y-axis' width
const NA = "-";

const blockTime = (i: number) => `${startTime(i)}-${i + 1 >= BLOCKS ? "24:00" : startTime(i + 1)}`;

// ── Proxy data ─────────────────────────────────────────────────────────────────────────────────
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const r1 = (v: number) => Math.round(v * 10) / 10;

type Plant = { cat: string; px: number; name: string };
/** Proxy plant list (central / state, PX price, plant name), cheapest first. */
const PLANTS: Plant[] = [
  { cat: "Must_Plants_cat", px: 200, name: "Must_Plants" },
  { cat: "central", px: 3257, name: "NNTPP" },
  { cat: "central", px: 3291, name: "VALLURNTECL" },
  { cat: "central", px: 3350, name: "NLCEXP" },
  { cat: "central", px: 3507, name: "NLCTS2EXP" },
  { cat: "central", px: 3511, name: "RSTPSU7" },
  { cat: "central", px: 3586, name: "RSTPSUITO6" },
  { cat: "central", px: 4252, name: "KUDGI" },
  { cat: "state", px: 4410, name: "STATE_TPS1" },
  { cat: "state", px: 4980, name: "STATE_GAS" },
];

type ProxyDay = {
  forecast: number[]; supply: number[]; gap: number[]; price: number[];
  /** Proposed sell quantity per block (≤ surplus). */
  bid: number[];
  /** Each plant's share of the bid per block. */
  plantBid: number[][];
};

function proxyDay(date: string): ProxyDay {
  const rnd = rng(hash(`rtm-single|${date}`));
  const forecast: number[] = [], supply: number[] = [], gap: number[] = [], price: number[] = [], bid: number[] = [];
  for (let i = 0; i < BLOCKS; i++) {
    const h = i / 4;
    const f = 470 + 45 * Math.sin(((h - 8) / 24) * 2 * Math.PI) + (rnd() - 0.5) * 6;
    const g = 70 + 60 * Math.sin(((h - 13) / 10) * 2 * Math.PI) + (rnd() - 0.5) * 30;
    forecast.push(r1(f)); gap.push(r1(g)); supply.push(r1(f + g));
    price.push(Math.round(2200 + 2400 * Math.max(0, Math.sin(((h - 12) / 24) * 2 * Math.PI)) + rnd() * 1500));
    bid.push(g > 0 ? Math.round(g * (0.35 + rnd() * 0.25)) : 0);
  }
  // Split each block's bid over the plants, costliest that still clear the price first.
  const plantBid = PLANTS.map(() => new Array<number>(BLOCKS).fill(0));
  for (let i = 0; i < BLOCKS; i++) {
    let left = bid[i];
    for (let p = PLANTS.length - 1; p >= 0 && left > 0; p--) {
      if (PLANTS[p].px > price[i] && p !== 0) continue;
      const take = Math.min(left, r1(5 + rnd() * 30));
      plantBid[p][i] = r1(take); left = r1(left - take);
    }
    if (left > 0) plantBid[0][i] = r1(plantBid[0][i] + left);
  }
  return { forecast, supply, gap, price, bid, plantBid };
}

// ── View ───────────────────────────────────────────────────────────────────────────────────────
export function RtmSingleBidView({ date, nowB, live, notify }: { date: string; nowB: number; live: boolean; notify: (s: string) => void }) {
  const day = useMemo(() => proxyDay(date), [date]);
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
  const open = (i: number) => !live || i > nowB + 1; // still biddable

  // Bid inputs (proxy until the bid API exists).
  const [qty, setQty] = useState<Record<number, number>>({});
  const [sel, setSel] = useState<Record<number, boolean>>({});
  const [rowOn, setRowOn] = useState<Record<string, boolean>>({ bid: true });
  const [plantOn, setPlantOn] = useState<Record<string, boolean>>({});
  const [side, setSide] = useState("Sell");
  const [mode, setMode] = useState("No change");
  const [idf, setIdf] = useState<"Auto" | "Manual">("Manual");
  const bidOf = (i: number) => (open(i) && (sel[i] ?? true) ? qty[i] ?? day.bid[i] : 0);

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
  const inp = "num h-6 w-full max-w-[52px] rounded border bg-card px-1 text-center text-[11px]";
  const isNow = (i: number) => live && i === nowB;
  const cols = `calc((100% - ${AXW}px) * ${PANEL_COLS / 20} - ${AXW}px) calc((100% - ${AXW}px) * ${(20 - PANEL_COLS) / 20} + ${2 * AXW}px)`;
  const unit = 100 / 20;

  const btn = (label: string, color: string, outline = false) => (
    <button key={label} type="button" onClick={() => notify(`${label} will be connected to the API.`)}
      className="h-8 w-full rounded-md text-[12.5px] font-medium shadow-sm transition-opacity hover:opacity-90"
      style={outline ? { border: `1px solid ${color}`, color } : { background: color, color: "#fff" }}>{label}</button>
  );
  const check = (on: boolean, onChange: (v: boolean) => void, disabled = false) => (
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-[hsl(var(--primary))]" />
  );
  const inputRow = (key: string, name: string, value: (i: number) => number, tone?: string) => (
    <tr key={key}>
      <td colSpan={3} className={label} style={darkStyle}>{name}</td>
      <td className={cn(label, "px-0")} style={darkStyle}>{check(!!rowOn[key], (v) => setRowOn((r) => ({ ...r, [key]: v })))}</td>
      {blocks.map((i) => (
        <td key={i} className={cn(cell, isNow(i) && "bg-[color:var(--pos-soft)]")}>
          <input type="number" aria-label={`${name} block ${i + 1}`} defaultValue={value(i)} disabled={!open(i)} className={cn(inp, tone, "disabled:opacity-50")} />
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

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-xl border bg-card p-3">
        <div className="min-w-[1180px]">
          <div className="grid" style={{ gridTemplateColumns: cols }}>
            {/* Left panel */}
            <div className="flex min-w-0 flex-col gap-2.5 pr-3">
              <div className={dark} style={darkStyle}>
                <div className="font-semibold">RLDC</div>
                <div className="num mt-1 text-[15px]">144(SG) / 112(DC)</div>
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
                <button type="button" onClick={() => notify("Upload will be connected to the API.")} className="inline-flex h-8 items-center justify-center gap-1 rounded-md border text-[12px] hover:bg-accent"><Upload className="h-3.5 w-3.5" />Upload</button>
                {btn("Download", cv("--c-ipp"))}
              </div>
              {btn("Get Latest Data", cv("--c-isgs"))}
              <div className="grid grid-cols-2 gap-2">
                <select aria-label="Bid side" value={side} onChange={(e) => setSide(e.target.value)} className="h-8 rounded-md border bg-card px-2 text-[12px]"><option>Sell</option><option>Buy</option></select>
                <select aria-label="Bid mode" value={mode} onChange={(e) => setMode(e.target.value)} className="h-8 rounded-md border bg-card px-2 text-[12px]"><option>No change</option><option>Change</option></select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {btn("Bid", cv("--c-isgs"))}
                {btn("Withdraw Bid", cv("--neg"))}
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
                    <YAxis yAxisId="gap" width={AXW} tick={AX} tickLine={false} axisLine={false} label={{ value: "Gap (MW)", angle: -90, position: "insideLeft", style: { ...AX, textAnchor: "middle" } }} />
                    <YAxis yAxisId="mw" width={AXW} orientation="right" tick={AX} tickLine={false} axisLine={false} domain={[0, "dataMax + 40"]} tickFormatter={(v: number) => String(Math.round(v))}
                      label={{ value: "Demand (MW)", angle: 90, position: "insideRight", style: { ...AX, textAnchor: "middle" } }} />
                    <Tooltip content={({ active, payload }) => {
                      const d = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
                      if (!d) return null;
                      const [a, b] = d.t.split("-");
                      const rows: [string, string, number][] = [
                        ["Forecast", lg("deskForecast"), d.forecast], ["Supply", lg("totalSupply"), d.supply],
                        ["Surplus", lg("surplus"), d.gap > 0 ? d.gap : 0], ["Deficit", lg("deficit"), d.gap < 0 ? d.gap : 0],
                        ["Single Bid Qty", lg("singleBidQty"), d.single], ["Block Bid Qty", lg("blockBidQty"), d.block],
                        ["Reserved", lg("reserved"), d.reserved], ["RTM-Bid", lg("rtmBid"), d.rtmBid],
                      ];
                      return (
                        <div className="rounded-lg border bg-card px-3 py-2 text-[12px] shadow-md">
                          <div className="mb-1 font-semibold">Block {d.b} ({a} to {b})</div>
                          {rows.map(([n, c, v]) => (
                            <div key={n} className="flex items-center gap-1.5"><i className="inline-block h-2 w-2 rounded-full" style={{ background: c }} /><span>{n}:</span><b className="num">{v.toFixed(2)}</b></div>
                          ))}
                        </div>
                      );
                    }} />
                    <ReferenceLine yAxisId="gap" y={0} stroke={cv("--neg")} strokeWidth={1} />
                    {/* RTM-Bid (purple, labelled) at the bottom of the surplus, the rest of the surplus (green) on top */}
                    <Bar yAxisId="gap" dataKey="rtmBid" stackId="g" fill={lg("rtmBid")} fillOpacity={0.35} stroke={lg("rtmBid")} isAnimationActive={false}>
                      <LabelList dataKey="rtmBid" position="center" formatter={(v: unknown) => (Number(v) > 0 ? Number(v).toFixed(2) : "")} style={{ fontSize: 9, fill: "hsl(var(--foreground))" }} />
                    </Bar>
                    <Bar yAxisId="gap" dataKey="surplus" stackId="g" fill={lg("surplus")} fillOpacity={0.3} stroke={lg("surplus")} strokeOpacity={0.6} isAnimationActive={false} />
                    <Bar yAxisId="gap" dataKey="deficit" stackId="g" isAnimationActive={false}>
                      {data.map((d) => <Cell key={d.b} fill={lg("deficit")} fillOpacity={0.3} stroke={lg("deficit")} />)}
                    </Bar>
                    <Line yAxisId="mw" dataKey="forecast" stroke={lg("deskForecast")} strokeDasharray="5 4" dot={false} strokeWidth={1.4} isAnimationActive={false} />
                    <Line yAxisId="mw" dataKey="supply" stroke={lg("totalSupply")} dot={false} strokeWidth={1.6} isAnimationActive={false} />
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
                {inputRow("forceful", "Forceful Buy →", () => 0)}
                {inputRow("minSell", "Set Min Sell Price →", () => 0, "text-[color:var(--ch-neg)]")}
                {inputRow("mustSell", "Must Sell Percent →", () => 0)}
                {valueRow("(N-1) Quantum →", () => 0)}
                {valueRow("RTM Forecasted Price (Rs/MWh) →", (i) => day.price[i], { background: cv("--c-isgs"), color: "#fff" }, "font-medium")}
                <tr>
                  <td colSpan={4} className={label} style={darkStyle}>Buffer Price →</td>
                  {blocks.map((i) => <td key={i} className={cell}><input type="number" aria-label={`Buffer price block ${i + 1}`} defaultValue={40} className={inp} /></td>)}
                </tr>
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
              {blocks.map((i) => <Fragment key={i}><td className={cell}>{bidOf(i).toFixed(1)}</td><td className={cell}>{bidOf(i) > 0 ? 1 : NA}</td></Fragment>)}
            </tr>
            {bidPlants.map((p) => (
              <tr key={p.name}>
                <td className="border px-2 py-1.5 text-center text-[12px]">{p.name}</td>
                <td className="border px-2 py-1.5 text-center text-[12px]">{p.cat}</td>
                <td className={cell}>{p.px}</td>
                {blocks.map((i) => {
                  const v = open(i) ? day.plantBid[p.k][i] : 0;
                  return <Fragment key={i}><td className={cn(cell, v > 0 && "font-semibold text-[color:var(--ch-pos)]")}>{v.toFixed(1)}</td><td className={cell}>{v > 0 ? 1 : NA}</td></Fragment>;
                })}
              </tr>
            ))}
            {([
              ["Exchange Split:", () => "IEX-100_PXIL-0", undefined],
              ["Revision No", () => "3", { background: "var(--neg-soft)", color: cv("--neg") }],
              ["Prepared By", () => "EPM AI", undefined],
              ["Prepared At", () => "15:55", undefined],
              ["Approved/Rejected By", () => "EPM AI", undefined],
              ["Approved/Rejected Time", () => "15:55", undefined],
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
                  <span className="inline-block whitespace-nowrap rounded px-2 py-0.5 text-[10.5px] font-medium text-white" style={{ background: open(i) ? cv("--c-hydro") : cv("--muted") }}>
                    {open(i) ? "Pending" : "Cancelled_for_resubmission"}
                  </span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
