// Pins the DemandCalendar analytical helpers so the extraction (and later
// refactors of the calendar) can't change box-plot math, season classification,
// or colour parsing.
import { describe, it, expect } from "vitest";
import { calcBoxStats, seasonMonths, seasonOf, SEASONS_DEF, hx, fmt, stacks, fillToZero, tail } from "./helpers";

describe("fmt", () => {
  it("rounds and groups with en-IN", () => {
    expect(fmt(1234.6)).toBe("1,235");
    expect(fmt(1000)).toBe("1,000");
  });
});

describe("stacks", () => {
  it("accumulates positives up, skipping off layers", () => {
    const r = stacks([[1, 2], [3, 4]], new Set());
    expect(r.pT[0]).toBe(4);
    expect(r.pT[1]).toBe(6);
    expect(r.pT[2]).toBe(0);
    expect(r.L.map((l) => l.k)).toEqual([0, 1]);
  });
  it("omits a layer whose index is in `off`", () => {
    const r = stacks([[1], [2]], new Set([0]));
    expect(r.pT[0]).toBe(2);
    expect(r.L.map((l) => l.k)).toEqual([1]);
  });
});

describe("fillToZero", () => {
  it("draws a baseline-closed area path", () => {
    const g = { x: (b: number) => b, y: (v: number) => v };
    expect(fillToZero([5, 10], g)).toBe("M0,0L0,5L1,10L95,0Z");
  });
});

describe("tail", () => {
  it("labels a surplus with a + and the pos class", () => {
    const h = tail(100, 80);
    expect(h).toContain("Surplus");
    expect(h).toContain('class="pos">+20');
  });
  it("labels a deficit with the neg class", () => {
    const h = tail(80, 100);
    expect(h).toContain("Deficit");
    expect(h).toContain('class="neg">-20');
  });
});

describe("calcBoxStats", () => {
  it("computes the five-number summary", () => {
    expect(calcBoxStats([5, 1, 3, 2, 4])).toEqual({ min: 1, q1: 2, med: 3, q3: 4, max: 5 });
  });
  it("interpolates quantiles between points", () => {
    const s = calcBoxStats([0, 10]); // pos 0.25 -> 2.5, 0.5 -> 5, 0.75 -> 7.5
    expect(s).toEqual({ min: 0, q1: 2.5, med: 5, q3: 7.5, max: 10 });
  });
});

describe("seasonMonths", () => {
  it("lists the calendar months a range touches, wrapping the year", () => {
    expect(seasonMonths("2026-11-01", "2027-02-15")).toEqual([11, 12, 1, 2]);
  });
  it("handles a single-month range", () => {
    expect(seasonMonths("2026-04-10", "2026-04-20")).toEqual([4]);
  });
});

describe("seasonOf", () => {
  it("classifies a date by its month against the fixed season list", () => {
    expect(seasonOf(SEASONS_DEF, "2026-07-15")?.name).toBe("SW Monsoon");
    expect(seasonOf(SEASONS_DEF, "2026-01-02")?.name).toBe("Winter");
  });
  it("prefers an explicit from/to window when present", () => {
    const defs = [{ name: "Custom", label: "x", months: [], from: "2026-06-01", to: "2026-06-30" }];
    expect(seasonOf(defs, "2026-06-15")?.name).toBe("Custom");
    expect(seasonOf(defs, "2026-07-15")).toBeUndefined();
  });
});

describe("hx", () => {
  it("parses #rrggbb", () => {
    expect(hx("#1a2b3c")).toEqual([26, 43, 60]);
  });
  it("expands #rgb shorthand", () => {
    expect(hx("#abc")).toEqual([170, 187, 204]);
  });
});
