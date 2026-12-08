import { useMemo, type ComponentProps } from "react";
import { Chart as HighchartsChart } from "@highcharts/react";
import { useLegendColors } from "@/theme/LegendColorsProvider";
import { colorOf, isLegendKey, type LegendOverrides } from "@/theme/legendColors";

const LG = /var\(--lg-([A-Za-z]+)\)/g;

/** Swap every var(--lg-…) in Highcharts options for its colour now. Highcharts works out hover,
 *  opacity and PNG / SVG export from real colours, which a CSS variable is not. Returns the same
 *  object when nothing changes, so unrelated parts keep their identity. */
function resolve<T>(v: T, dark: boolean, o: LegendOverrides): T {
  if (typeof v === "string") {
    return (v.includes("var(--lg-") ? v.replace(LG, (m, k: string) => (isLegendKey(k) ? colorOf(k, dark, o) : m)) : v) as T;
  }
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => { const y = resolve(x, dark, o); if (y !== x) changed = true; return y; });
    return (changed ? out : v) as T;
  }
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) { const y = resolve(x, dark, o); if (y !== x) changed = true; out[k] = y; }
    return (changed ? out : v) as T;
  }
  return v;
}

/** Highcharts <Chart> that follows the shared legend colours (Theme → Legend colours): pass
 *  lg("…") colours in the options and the chart redraws when the user changes them. */
export function Chart(props: ComponentProps<typeof HighchartsChart>) {
  const { isDark, overrides } = useLegendColors();
  const options = useMemo(() => resolve(props.options, isDark, overrides), [props.options, isDark, overrides]);
  return <HighchartsChart {...props} options={options} />;
}
