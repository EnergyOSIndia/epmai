// Shared pure chart math and SVG path builders.
//
// Consolidated (refactor Step 2) from per-component copies that were defined
// independently in DemandCalendar.tsx and WeekSupplyGrid.tsx. Each function
// here is a behavioural match of the copies it replaced for the 96-block series
// those components pass:
//   - niceStep / linePath were byte-identical in both components.
//   - areaPath / singleStats were written with a hardcoded `96` in one copy and
//     `arr.length` in the other; the length-based form here produces identical
//     output for 96-length inputs (the only inputs either call site passes).
// See chartMath.test.ts, which pins these outputs.

export type Geom = { x: (b: number) => number; y: (v: number) => number };

/** "Nice" axis step: the 1 / 2 / 5 / 10 × 10ⁿ increment closest to range / n. */
export function niceStep(range: number, n: number): number {
  const s = range / n, p = Math.pow(10, Math.floor(Math.log10(s || 1))), f = s / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}

/** SVG path for a polyline through `a`, mapped through the geometry `g`. */
export const linePath = (a: number[], g: Geom): string =>
  a.map((v, b) => (b ? "L" : "M") + g.x(b) + "," + g.y(v)).join("");

/** Closed SVG path for the filled band between the `lo` and `hi` series. */
export const areaPath = (lo: number[], hi: number[], g: Geom): string => {
  let d = "M" + g.x(0) + "," + g.y(hi[0]);
  for (let b = 1; b < hi.length; b++) d += "L" + g.x(b) + "," + g.y(hi[b]);
  for (let b = hi.length - 1; b >= 0; b--) d += "L" + g.x(b) + "," + g.y(lo[b]);
  return d + "Z";
};

/** Peak index, min index, average and energy (MU, at 15-min blocks) of a single
 *  block series. `mu = sum × 0.00025` = `(sum × 0.25 MWh) / 1000`. */
export function singleStats(a: number[]): { pk: number; mn: number; avg: number; mu: number } {
  let pk = 0, mn = 0, sum = 0;
  a.forEach((v, b) => { if (v > a[pk]) pk = b; if (v < a[mn]) mn = b; sum += v; });
  return { pk, mn, avg: sum / a.length, mu: sum * 0.00025 };
}
