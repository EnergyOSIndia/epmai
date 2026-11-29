// Characterization tests for the market slice REDUCER. Pins the latest-wins
// guard, the "show empty detail under the error on reject" behaviour, and the
// sync-reject early-return (a failed Sync leaves shown data as-is).
import { describe, it, expect } from "vitest";
import reducer, { fetchMarketDay, fetchMarketRange } from "./marketApiSlice";

const init = () => reducer(undefined, { type: "@@INIT" });

describe("market reducer — fetchMarketDay (guarded; empty detail under error on reject)", () => {
  const arg = { date: "2026-11-01" };

  it("fulfilled stores the payload and clears the error", () => {
    const payload = { date: "2026-11-01", detail: {} as never };
    let s = reducer(init(), fetchMarketDay.pending("r", arg));
    s = reducer(s, fetchMarketDay.fulfilled(payload, "r", arg));
    expect(s.day).toBe(payload);
    expect(s.dayError).toBeNull();
    expect(s.dayLoading).toBe(false);
  });

  it("ignores a stale fulfilled", () => {
    let s = reducer(init(), fetchMarketDay.pending("rNEW", arg));
    s = reducer(s, fetchMarketDay.fulfilled({ date: "x", detail: {} as never }, "rOLD", arg));
    expect(s.day).toBeNull();
  });

  it("rejected fills day with an empty detail for the requested date, plus the error", () => {
    let s = reducer(init(), fetchMarketDay.pending("r", arg));
    s = reducer(s, fetchMarketDay.rejected(new Error("boom"), "r", arg));
    expect(s.dayError).toBe("boom");
    expect(s.day?.date).toBe("2026-11-01");
    expect(s.day?.detail).toBeTruthy(); // emptyMarketDetail(), not null
  });
});

describe("market reducer — fetchMarketRange (sync reject leaves data as-is)", () => {
  const arg = (sync?: boolean) => ({ from_date: "2026-11-02", to_date: "2026-11-08", sync });

  it("a non-sync reject resets range and sets the error", () => {
    let s = reducer(init(), fetchMarketRange.pending("r", arg(false)));
    s = reducer(s, fetchMarketRange.rejected(new Error("boom"), "r", arg(false)));
    expect(s.rangeError).toBe("boom");
    expect(s.range).toEqual({ from: "2026-11-02", to: "2026-11-08", days: {} });
  });

  it("a sync reject only clears loading (keeps range and error as they were)", () => {
    let s = reducer(init(), fetchMarketRange.pending("r", arg(true)));
    s = reducer(s, fetchMarketRange.rejected(new Error("boom"), "r", arg(true)));
    expect(s.rangeLoading).toBe(false);
    expect(s.range).toBeNull();     // unchanged from init
    expect(s.rangeError).toBeNull(); // not set on a sync failure
  });
});
