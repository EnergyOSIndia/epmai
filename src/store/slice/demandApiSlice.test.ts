// Characterization tests for the demand slice REDUCER (not the network thunks).
// They pin the exact state transitions — the latest-request-wins guard, the
// sync-skip-loading flag, null-on-reject, the bespoke dayDataId side effect, and
// the error fallbacks — so any future reducer refactor (e.g. a requestSlot
// helper) can be proven behaviour-preserving. Actions are built with RTK's own
// thunk action creators (thunk.pending/fulfilled/rejected).
import { describe, it, expect } from "vitest";
import reducer, {
  fetchDemandForecast,
  fetchDayAhead,
  fetchWeekDayAhead,
  fetchWeather,
} from "./demandApiSlice";
import type { DemandCalendarData, DayAheadData, WeatherBlocks } from "../features/demandTypes";

const init = () => reducer(undefined, { type: "@@INIT" });
const sentinel = <T>(tag: string) => ({ __tag: tag }) as unknown as T;

describe("demand reducer — fetchDemandForecast (non-guarded slot)", () => {
  it("pending sets loading and clears error", () => {
    const s = reducer(init(), fetchDemandForecast.pending("r1", undefined));
    expect(s.loading).toBe(true);
    expect(s.error).toBeNull();
  });

  it("fulfilled stores the payload and clears loading", () => {
    const payload = sentinel<DemandCalendarData>("month");
    const s = reducer(init(), fetchDemandForecast.fulfilled(payload, "r1", undefined));
    expect(s.loading).toBe(false);
    expect(s.data).toBe(payload);
  });

  it("rejected sets the error fallback and clears loading", () => {
    const s = reducer(init(), fetchDemandForecast.rejected(new Error(""), "r1", undefined));
    expect(s.loading).toBe(false);
    expect(s.error).toBe("Failed to load month forecast");
  });
});

describe("demand reducer — fetchDayAhead (guarded slot, null-on-reject, dayDataId)", () => {
  const arg = (data_id?: number) => ({ date: "2026-11-01", data_id });

  it("pending records the requestId, sets loading, clears error", () => {
    const s = reducer(init(), fetchDayAhead.pending("rA", arg()));
    expect(s.dayRequestId).toBe("rA");
    expect(s.dayLoading).toBe(true);
    expect(s.dayError).toBeNull();
  });

  it("fulfilled (matching requestId) stores data and derives dayDataId", () => {
    const payload = sentinel<DayAheadData>("day");
    let s = reducer(init(), fetchDayAhead.pending("rA", arg(102120)));
    s = reducer(s, fetchDayAhead.fulfilled(payload, "rA", arg(102120)));
    expect(s.dayLoading).toBe(false);
    expect(s.dayData).toBe(payload);
    expect(s.dayDataId).toBe(102120);
  });

  it("fulfilled defaults dayDataId to 102110 when arg has none", () => {
    const payload = sentinel<DayAheadData>("day");
    let s = reducer(init(), fetchDayAhead.pending("rA", arg()));
    s = reducer(s, fetchDayAhead.fulfilled(payload, "rA", arg()));
    expect(s.dayDataId).toBe(102110);
  });

  it("ignores a STALE fulfilled (requestId mismatch)", () => {
    let s = reducer(init(), fetchDayAhead.pending("rNEW", arg()));
    const before = s;
    s = reducer(s, fetchDayAhead.fulfilled(sentinel<DayAheadData>("old"), "rOLD", arg()));
    expect(s.dayData).toBeNull();      // stale result not applied
    expect(s.dayLoading).toBe(before.dayLoading); // still loading
  });

  it("rejected (matching) nulls the data and sets the error", () => {
    let s = reducer(init(), fetchDayAhead.pending("rA", arg()));
    s = reducer(s, fetchDayAhead.rejected(new Error("boom"), "rA", arg()));
    expect(s.dayLoading).toBe(false);
    expect(s.dayData).toBeNull();
    expect(s.dayError).toBe("boom");
  });
});

describe("demand reducer — fetchWeekDayAhead (sync-skip-loading, {from,days} mapping)", () => {
  const arg = (sync?: boolean) => ({ from_date: "2026-11-02", to_date: "2026-11-08", sync });

  it("pending sets loading when NOT a sync refresh", () => {
    const s = reducer(init(), fetchWeekDayAhead.pending("rW", arg(false)));
    expect(s.weekAheadLoading).toBe(true);
  });

  it("pending leaves loading false on a sync refresh (keeps current data visible)", () => {
    const s = reducer(init(), fetchWeekDayAhead.pending("rW", arg(true)));
    expect(s.weekAheadLoading).toBe(false);
  });

  it("fulfilled maps payload to { from, days }", () => {
    const payload = { from: "2026-11-02", days: [], changed: false };
    let s = reducer(init(), fetchWeekDayAhead.pending("rW", arg(false)));
    s = reducer(s, fetchWeekDayAhead.fulfilled(payload, "rW", arg(false)));
    expect(s.weekAhead).toEqual({ from: "2026-11-02", days: [] });
  });
});

describe("demand reducer — fetchWeather (null-on-reject)", () => {
  const arg = { date: "2026-11-01", client_id: "c1" };

  it("fulfilled stores the payload", () => {
    const payload = { date: "2026-11-01", locations: {} as Record<string, WeatherBlocks> };
    let s = reducer(init(), fetchWeather.pending("rWe", arg));
    s = reducer(s, fetchWeather.fulfilled(payload, "rWe", arg));
    expect(s.weather).toBe(payload);
  });

  it("rejected nulls the weather and sets the fallback error", () => {
    let s = reducer(init(), fetchWeather.pending("rWe", arg));
    s = reducer(s, fetchWeather.rejected(new Error(""), "rWe", arg));
    expect(s.weather).toBeNull();
    expect(s.weatherError).toBe("Failed to load weather");
  });
});
