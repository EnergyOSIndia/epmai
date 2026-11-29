// Characterization tests for the pure utilities in engine.ts.
// These lock in CURRENT behavior before any refactor extracts or moves these
// functions. They assert the contracts the rest of the app depends on
// (determinism of the seeded RNG, series math, number formatting) — not an
// idealized spec. If a refactor changes an output here, that is a regression.
import { describe, it, expect } from "vitest";
import {
  clamp, isN, sum, maxI, minI, avg, maxOf, minOf,
  inr, fmtv, mw, crore, lakh, pct, money,
  rng, smooth,
  tfIdx, tfName, modName, isTf, isMod, is96f,
} from "./engine";

describe("series helpers", () => {
  it("clamp bounds a value to [a,b]", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(42, 0, 10)).toBe(10);
  });

  it("isN only accepts finite-typed numbers (NaN/null/strings rejected)", () => {
    expect(isN(3)).toBe(true);
    expect(isN(0)).toBe(true);
    expect(isN(NaN)).toBe(false);
    expect(isN(null)).toBe(false);
    expect(isN("3")).toBe(false);
    expect(isN(undefined)).toBe(false);
  });

  it("sum treats null/holes as 0", () => {
    expect(sum([1, 2, 3])).toBe(6);
    expect(sum([1, null, 3])).toBe(4);
    expect(sum([])).toBe(0);
  });

  it("maxI/minI return the index of the max/min, ignoring nulls", () => {
    expect(maxI([1, 9, 3])).toBe(1);
    expect(minI([5, 2, 8])).toBe(1);
    expect(maxI([3, null, 7, 2])).toBe(2);
  });

  it("avg ignores nulls and returns 0 for an all-null series", () => {
    expect(avg([2, 4, 6])).toBe(4);
    expect(avg([2, null, 6])).toBe(4);
    expect(avg([null, null])).toBe(0);
    expect(avg([])).toBe(0);
  });

  it("maxOf/minOf operate over non-null values", () => {
    expect(maxOf([1, 5, 3])).toBe(5);
    expect(minOf([4, 1, 9])).toBe(1);
    expect(maxOf([2, null, 8])).toBe(8);
  });
});

describe("number formatting", () => {
  it("inr groups with the en-IN (lakh/crore) convention", () => {
    expect(inr(1000)).toBe("1,000");
    expect(inr(100000)).toBe("1,00,000");
    expect(inr(1234.567, 2)).toBe("1,234.57");
    expect(inr(0)).toBe("0");
  });

  it("fmtv picks fraction digits by magnitude", () => {
    expect(fmtv(500)).toBe("500");       // integer -> no decimals
    expect(fmtv(5.5)).toBe("5.50");      // abs < 10 and non-integer -> 2 dp
    expect(fmtv(50.5)).toBe("50.5");     // 10 <= abs < 100 and non-integer -> 1 dp
  });

  it("mw rounds to a whole MW value", () => {
    expect(mw(1234.6)).toBe("1,235");
    expect(mw(999.4)).toBe("999");
  });

  it("crore/lakh render currency-scaled strings", () => {
    expect(crore(1e7)).toBe("₹1.00 Cr");
    expect(lakh(1e5)).toBe("₹1.0 L");
  });

  it("pct shows an explicit + only for positive values", () => {
    expect(pct(5)).toBe("+5.0%");
    expect(pct(-3.2)).toBe("-3.2%");
    expect(pct(0)).toBe("0.0%");
    expect(pct(1.25, 2)).toBe("+1.25%");
  });

  it("money switches between Cr and lakh at 1e7", () => {
    expect(money(2e7)).toEqual(["2.00", "₹ Cr"]);
    expect(money(5e5)).toEqual(["5.0", "₹ lakh"]);
  });
});

describe("seeded RNG and smoothing (must stay deterministic)", () => {
  it("rng is deterministic for a given seed and yields [0,1)", () => {
    const a = rng(42);
    const b = rng(42);
    const seqA = [a(), a(), a(), a()];
    const seqB = [b(), b(), b(), b()];
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("different seeds produce different sequences", () => {
    const a = rng(1);
    const b = rng(2);
    expect(a()).not.toBe(b());
  });

  it("smooth is deterministic, length-preserving and amplitude-bounded", () => {
    const s1 = smooth(96, 7, 3);
    const s2 = smooth(96, 7, 3);
    expect(s1).toEqual(s2);
    expect(s1).toHaveLength(96);
    for (const v of s1) expect(Math.abs(v)).toBeLessThanOrEqual(3 + 1e-9);
  });
});

describe("id / horizon helpers", () => {
  it("tfIdx and tfName resolve a known horizon id", () => {
    expect(tfIdx("da")).toBeGreaterThanOrEqual(0);
    expect(typeof tfName("da")).toBe("string");
    expect(tfName("da").length).toBeGreaterThan(0);
  });

  it("modName returns the display name of a module", () => {
    expect(typeof modName("demand")).toBe("string");
    expect(modName("demand").length).toBeGreaterThan(0);
  });

  it("isTf / isMod are correct type guards", () => {
    expect(isTf("da")).toBe(true);
    expect(isTf("nope")).toBe(false);
    expect(isMod("demand")).toBe(true);
    expect(isMod("nope")).toBe(false);
  });

  it("is96f is true only for intra-day and day-ahead", () => {
    expect(is96f("id")).toBe(true);
    expect(is96f("da")).toBe(true);
    expect(is96f("wk")).toBe(false);
    expect(is96f("yr")).toBe(false);
  });
});
