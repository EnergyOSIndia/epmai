// The hourly weather chart (Highcharts) shared by the Overview and the Demand pages' weather card:
// wind bars (wide, light), temperature / feels-like (sun · moon · cloud on it) on the left axis, humidity
// and — when given — actual / forecast demand on one right-hand label column ("18k · 80%"), the
// "hours still to come" shading today, wind + gust arrow and the hour's first block under each bar.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChartOptions } from "@highcharts/react";
import { Chart } from "@/components/chart/HChart";
import type { LegendItem } from "@/components/dayahead/InteractiveLegend";
import { supplyTooltipHtml, type TipRow } from "@/components/weeksupply/SupplyTooltip";
import { currentBlock, todayIso } from "@/components/weeksupply/weekSupplyData";
import type { WeatherDay } from "@/lib/dayahead";
import { colorOf, lg } from "@/theme/legendColors";
import { useLegendColors } from "@/theme/LegendColorsProvider";

/* eslint-disable @typescript-eslint/no-explicit-any -- Highcharts callback contexts */

export const AXIS = { color: "#64748b", fontSize: "10px" };
export const GRID = "#e2e8f0";

/** Height of an element, kept up to date (the charts fill their card). */
export function useBoxHeight<T extends HTMLElement>() {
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

/** Fades every series but `key`'s (null: all back to normal) — the legend's hover highlight. Bar pieces
 *  carry their own key per point (RTM / DAM share one bar). */
export function highlight(chart: any, key: string | null) {
  if (!chart?.series) return;
  const dim = 0.15;
  for (const s of chart.series) {
    if (s.options.custom?.bar) {
      for (const p of s.points ?? []) p.graphic?.attr({ opacity: !key || p.options?.custom?.key === key ? 1 : dim });
      continue;
    }
    const name = s.linkedParent?.name ?? s.name;
    // Back to the series' own opacity (e.g. the light MAPE / wind bars), not a flat 1.
    const own = typeof s.options.opacity === "number" ? s.options.opacity : 1;
    const op = !key || name === key ? own : dim * own;
    s.group?.attr({ opacity: op });
    s.markerGroup?.attr({ opacity: op });
  }
}

/** Series shown unless their legend item is hidden (a faded forecast series follows its main one). */
export const showing = <T extends { name?: string; linkedTo?: string }>(series: T[], hidden: Set<string>): T[] =>
  series.map((x) => ({ ...x, visible: !hidden.has(x.linkedTo ? series.find((y) => (y as any).id === x.linkedTo)?.name ?? "" : x.name ?? "") }));

export const WX_LEGEND: LegendItem[] = [
  { key: "Temperature", label: "Temperature", color: lg("temperature"), mark: "line" },
  { key: "Temperature Feels Like", label: "Temperature Feels Like", color: lg("feelsLike"), mark: "line" },
  { key: "Humidity", label: "Humidity", color: lg("humidity"), mark: "line", dashed: true },
  { key: "Wind", label: "Wind", color: lg("windBar"), mark: "bar" },
  { key: "Actual Demand", label: "Actual Demand", color: lg("actual"), mark: "line" },
  { key: "Forecast Demand", label: "Forecast Demand", color: lg("actual"), mark: "line", dashed: true },
];


export function WeatherChart({ day, date, avg = false, height, hidden, onChart, actual, forecast, onPick }: {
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
        // A little lighter, so the lines over the bars read clearly.
        { type: "column", name: "Wind", color: lg("windBar"), opacity: 0.75, data: hrs.map((x) => x.wind) },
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

