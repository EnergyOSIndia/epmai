// Pins the behavior of the shared chart-math utils so the Step 2 consolidation
// (and later refactors) can't silently change rendered chart geometry.
import { describe, it, expect } from "vitest";
import { niceStep, linePath, areaPath, singleStats, type Geom } from "./chartMath";

// Identity geometry so the asserted paths are easy to read.
const id: Geom = { x: (b) => b, y: (v) => v };

describe("niceStep", () => {
  it("rounds range/n to a 1/2/5/10 × 10ⁿ increment", () => {
    expect(niceStep(1000, 5)).toBe(200); // 200 -> f=2 -> 2×100
    expect(niceStep(100, 4)).toBe(20);   // 25  -> f=2.5 -> 2×10
    expect(niceStep(10, 5)).toBe(2);     // 2   -> f=2 -> 2×1
    expect(niceStep(25, 5)).toBe(5);     // 5   -> f=5 -> 5×1
    expect(niceStep(35, 5)).toBe(10);    // 7   -> f=7 -> 10×1 (f<7 is false at exactly 7)
  });

  it("handles a zero range without throwing", () => {
    expect(Number.isFinite(niceStep(0, 5))).toBe(true);
  });
});

describe("linePath", () => {
  it("emits an M then L commands through the series", () => {
    expect(linePath([1, 2, 3], id)).toBe("M0,1L1,2L2,3");
    expect(linePath([5], id)).toBe("M0,5");
  });
});

describe("areaPath", () => {
  it("draws hi left-to-right then lo right-to-left and closes", () => {
    expect(areaPath([0, 0], [2, 3], id)).toBe("M0,2L1,3L1,0L0,0Z");
  });

  it("is length-general (matches a 96-length band)", () => {
    const hi = Array.from({ length: 96 }, (_, b) => b + 1);
    const lo = Array.from({ length: 96 }, () => 0);
    const d = areaPath(lo, hi, id);
    expect(d.startsWith("M0,1")).toBe(true);
    expect(d.endsWith("L0,0Z")).toBe(true);
  });
});

describe("singleStats", () => {
  it("reports peak/min indices, average and energy", () => {
    expect(singleStats([1, 3, 2])).toEqual({ pk: 1, mn: 0, avg: 2, mu: 6 * 0.00025 });
  });

  it("averages over the actual length (== /96 for a full day)", () => {
    const a = Array.from({ length: 96 }, () => 4);
    const s = singleStats(a);
    expect(s.avg).toBe(4);
    expect(s.mu).toBe(96 * 4 * 0.00025);
  });
});
