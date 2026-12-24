import { useMemo, useRef } from "react";
import type { ChartOptions } from "@highcharts/react";
import { Chart } from "@/components/chart/HChart";
import "@highcharts/react/options/Exporting";
// Highcharts' no-data module (from the same es-modules build @highcharts/react uses): a chart whose
// series are all empty shows "No data available".
import "highcharts/es-modules/masters/modules/no-data-to-display.src.js";
import { chartTooltipHtml } from "./ChartTooltip";
import { BLOCKS, SERIES, type BlockPoint, type Exchange } from "./marketDetailData";

const AXIS = { color: "#64748b", fontSize: "9px" };
const TICKS = Array.from({ length: 24 }, (_, i) => 1 + i * 4); // 1, 5, 9 … 93

/* eslint-disable @typescript-eslint/no-explicit-any -- Highcharts callback contexts */

/** One exchange's day in one market: Buy / Sell bars and MCV / ACV lines on MW (left), MCP / ACP
 *  lines on ₹/MWh (right, fixed 0–10k). The current block is shaded when `currentBlock` is set.
 *  `onOpen`: clicking the plot (not the legend or menu) opens the chart full size.
 *  `tooltipOutside` false keeps the tooltip inside the chart (needed in the pop-up). */
export function ExchangeChart({ exchange, data, pointWidth, currentBlock, height, onOpen, tooltipOutside = true, compact = false, only, actual, overlay = false }: {
  exchange: Exchange;
  /** Forecast charts (with `only`): the actual values, same shape as `data`. Actual is drawn solid
   *  up to its last block and the forecast dotted after it; `overlay`: both drawn all day. */
  actual?: BlockPoint[];
  overlay?: boolean;
  /** Show only these series (by name, e.g. Buy / Sell / MCP / MCV for a forecast); default all. */
  only?: readonly string[];
  /** Month-calendar boxes: no axis labels, grid, legend or export menu. */
  compact?: boolean;
  height: number;
  onOpen?: () => void;
  tooltipOutside?: boolean;
  data: BlockPoint[];
  pointWidth: number;
  currentBlock: number | null;
}) {
  // No data = the API sent no blocks for this market on this exchange: the series go empty and
  // Highcharts shows "No data available" over the axes. Blocks sent as 0 are data — flat lines.
  const hasData = data.some((d) => d.buyMW !== null);
  const hasMW = data.some((d) => d.buyMW || d.sellMW || d.mcvMW || d.acvMW);
  // Price axis: 0–10k as usual; higher (in 5k steps) when a price goes above 10k (e.g. HPDAM ~20k).
  const priceTop = Math.max(10000, Math.ceil(Math.max(0, ...[...data, ...(actual ?? [])].map((d) => Math.max(d.mcpPrice ?? 0, d.acpPrice ?? 0))) / 5000) * 5000);
  // Kept in a ref so a new callback each render doesn't rebuild the chart options.
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const clickable = !!onOpen;
  const options = useMemo<ChartOptions>(() => {
    const open = () => openRef.current?.();
    const line = { type: "spline" as const, marker: { enabled: false } };
    const seriesOf = (key: (typeof SERIES)[number]["key"]) => (hasData ? data.map((d) => [d.block, d[key]]) : []);
    const cfg = Object.fromEntries(SERIES.map((s) => [s.name, s]));
    const o: ChartOptions = {
      chart: {
        animation: false, height, spacing: [10, 8, 6, 4], backgroundColor: "transparent",
        style: { fontFamily: "inherit", cursor: clickable ? "pointer" : "default" },
        // The tooltip is drawn outside the chart; hide it as soon as the mouse leaves.
        events: {
          click: open,
          load(this: any) {
            const c = this;
            c.container.addEventListener("mouseleave", () => { c.pointer?.reset(false, 0); c.tooltip?.hide(0); });
          },
        },
      },
      // No title: the exchange names head the columns above the grid.
      title: { text: undefined },
      credits: { enabled: false },
      lang: { noData: "No data available" },
      noData: { style: { fontSize: "12px", fontWeight: "600", color: "#94a3b8" } },
      accessibility: { enabled: false },
      exporting: {
        buttons: {
          contextButton: {
            menuItems: ["viewFullscreen", "separator", "downloadPNG", "downloadCSV"],
            symbolSize: 10, height: 18, width: 20, symbolX: 10, symbolY: 9, y: -2,
            theme: { fill: "transparent", stroke: "none" } as any,
          },
        },
        filename: `market-${exchange}`,
      },
      xAxis: {
        min: 0.5, max: BLOCKS + 0.5, tickPositions: TICKS, startOnTick: false, endOnTick: false,
        // Highcharts' own label step: every tick (1, 5, 9 … 93) when they fit, every 2nd / 4th when the
        // chart is narrow (table open). No ellipsis, which used to cut "13", "17" … and leave "1 5 9".
        labels: { style: { ...AXIS, textOverflow: "none", whiteSpace: "nowrap" }, autoRotation: [] },
        lineColor: "hsl(var(--border))", tickLength: 0,
        plotBands: currentBlock ? [{ from: currentBlock - 0.5, to: currentBlock + 0.5, color: "hsl(var(--accent) / 0.7)", zIndex: 0 }] : [],
      },
      yAxis: [
        {
          title: { text: undefined }, labels: { style: AXIS }, lineWidth: 0, min: 0,
          gridLineDashStyle: "Dash", gridLineColor: "hsl(var(--border))",
          ...(hasMW ? {} : { max: 4, tickPositions: [0, 2, 4] }),
        },
        {
          title: { text: undefined }, labels: { style: AXIS }, opposite: true, lineWidth: 0,
          min: 0, max: priceTop, tickPositions: [0, priceTop / 2, priceTop], gridLineWidth: 0,
        },
      ],
      legend: {
        align: "center", verticalAlign: "bottom", margin: 4, padding: 2, itemDistance: 10,
        // Highcharts' own symbols: square-ified rectangles with a full radius give Buy / Sell
        // circles; the lines get a short line (MCV dashed). Click hides / shows a series.
        symbolWidth: 14, symbolHeight: 8, symbolRadius: 4, squareSymbol: true,
        itemStyle: { fontSize: "9px", fontWeight: "600", color: "hsl(var(--foreground))" },
        itemHoverStyle: { color: "hsl(var(--foreground))" },
        itemHiddenStyle: { color: "hsl(var(--muted-foreground) / 0.5)" },
      },
      tooltip: {
        shared: true, useHTML: true, outside: tooltipOutside, hideDelay: 0, animation: false,
        backgroundColor: "hsl(var(--popover))", borderColor: "hsl(var(--border))", borderRadius: 8, padding: 8,
        shadow: { color: "rgba(15,23,42,0.12)", offsetX: 0, offsetY: 2, width: 6 },
        formatter(this: any) { return chartTooltipHtml(this); },
        // Keep the outside tooltip inside the window so it can't add a page scrollbar.
        positioner(this: any, w: number, h: number, point: any) {
          const pos = this.getPosition(w, h, point);
          const r = this.chart.container.getBoundingClientRect();
          const pad = 6, edge = 32;
          return {
            x: Math.max(pad - r.left, Math.min(pos.x, window.innerWidth - edge - w - r.left)),
            y: Math.max(pad - r.top, Math.min(pos.y, window.innerHeight - edge - h - r.top)),
          };
        },
      },
      plotOptions: {
        // Hovering a legend item (or a series) highlights it: the others fade, a line thickens.
        series: { animation: false, cursor: clickable ? "pointer" : undefined, point: { events: { click: open } }, states: { normal: { animation: { duration: 0 } }, inactive: { enabled: true, opacity: 0.15, animation: { duration: 0 } }, hover: { lineWidthPlus: 1, animation: { duration: 0 } } } },
        // Bars fill ~70% of a block's slot, capped at pointWidth, so they never run into each other.
        column: { grouping: false, borderWidth: 0, maxPointWidth: pointWidth, pointPadding: 0.15, groupPadding: 0 },
      },
      series: [
        // Buy / Sell: overlapping bars.
        { type: "column", name: "Buy", color: cfg.Buy.color, data: seriesOf("buyMW"), yAxis: 0 },
        { type: "column", name: "Sell", color: cfg.Sell.color, data: seriesOf("sellMW"), yAxis: 0, opacity: 0.85 },
        { ...line, name: "MCP", color: cfg.MCP.color, data: seriesOf("mcpPrice"), yAxis: 1, lineWidth: 2 },
        { ...line, name: "ACP", color: cfg.ACP.color, data: seriesOf("acpPrice"), yAxis: 1, lineWidth: 1.5 },
        { ...line, name: "ACV", color: cfg.ACV.color, data: seriesOf("acvMW"), yAxis: 0, lineWidth: 1.5 },
        { ...line, name: "MCV", color: cfg.MCV.color, data: seriesOf("mcvMW"), yAxis: 0, lineWidth: 1.5, dashStyle: "Dash" },
      ],
    };
    if (only) o.series = (o.series as { name?: string }[]).filter((s) => only.includes(s.name ?? "")) as ChartOptions["series"];
    // Actual vs forecast: each series as its actual (solid, in the legend) and a linked forecast series
    // (dotted lines; bars faded with a dotted outline). Actual runs up to the last block that has one and
    // the forecast from there on (the lines meet at that block), or both all day with `overlay`.
    if (only && actual) {
      const KEY = { Buy: "buyMW", Sell: "sellMW", MCP: "mcpPrice", MCV: "mcvMW" } as const;
      const last = overlay ? BLOCKS : actual.reduce((m, d) => (d.buyMW ?? d.sellMW ?? d.mcpPrice ?? d.mcvMW) != null ? Math.max(m, d.block) : m, 0);
      o.series = (o.series as Record<string, any>[]).flatMap((s) => {
        const key = KEY[s.name as keyof typeof KEY];
        if (!key) return [s];
        const bar = s.type === "column";
        const act = hasData || actual.some((d) => d[key] != null) ? actual.map((d) => [d.block, d.block <= last ? d[key] : null]) : [];
        const startF = overlay ? 1 : bar ? last + 1 : Math.max(1, last);
        const fc = hasData ? data.map((d) => [d.block, d.block >= startF ? (!overlay && !bar && d.block === last ? actual[last - 1]?.[key] ?? d[key] : d[key]) : null]) : [];
        return [
          { ...s, data: act, custom: { tip: `${s.name} actual` }, dashStyle: undefined, ...(bar ? {} : { lineWidth: 2 }) },
          { ...s, data: fc, linkedTo: ":previous", custom: { tip: `${s.name} forecast` }, dashStyle: bar ? "Dot" : "ShortDot",
            ...(bar ? { opacity: 0.35, borderWidth: 1, borderColor: s.color } : { lineWidth: 2 }) },
        ];
      }) as ChartOptions["series"];
    }
    if (compact) {
      o.chart = { ...o.chart, spacing: [2, 0, 0, 0] };
      o.legend = { enabled: false };
      o.exporting = { enabled: false };
      o.noData = { style: { fontSize: "10px", fontWeight: "600", color: "#94a3b8" } };
      o.xAxis = { ...(o.xAxis as object), labels: { enabled: false }, lineWidth: 0 };
      o.yAxis = (o.yAxis as object[]).map((a) => ({ ...a, labels: { enabled: false }, gridLineWidth: 0 }));
    }
    return o;
  }, [exchange, data, pointWidth, currentBlock, hasData, hasMW, priceTop, height, clickable, tooltipOutside, compact, only, actual, overlay]);

  // Remount when the left axis switches between fitted and the fixed empty 0–4: a chart update
  // keeps the old max / tickPositions, which squashed real data into 0–4.
  return <Chart key={`${hasData ? "d" : "none"}-${hasMW ? "mw" : "flat"}`} options={options} containerProps={{ style: { height, width: "100%" } }} />;
}
