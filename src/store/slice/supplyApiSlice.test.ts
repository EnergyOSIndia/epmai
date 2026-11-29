// Characterization tests for the supply slice REDUCER. Pins the latest-wins
// guard, sync-skip-loading, custom fulfilled mappings, null-on-reject (avg), and
// the "only set error when not a sync refresh" rule (period).
import { describe, it, expect } from "vitest";
import reducer, {
  fetchWeekPlantSupply,
  fetchAvgSupply,
  fetchPeriodAvgSupply,
} from "./supplyApiSlice";
import type { AvgSupply, SupplyGraph } from "../features/supplyTypes";

const init = () => reducer(undefined, { type: "@@INIT" });
const sentinel = <T>(tag: string) => ({ __tag: tag }) as unknown as T;

describe("supply reducer — fetchWeekPlantSupply (sync-skip, {graph,from,to,days})", () => {
  const arg = (sync?: boolean) => ({ from_date: "2026-11-02", to_date: "2026-11-08", graph: "category" as SupplyGraph, sync });

  it("pending sets loading only when not a sync refresh", () => {
    expect(reducer(init(), fetchWeekPlantSupply.pending("r", arg(false))).weekLoading).toBe(true);
    expect(reducer(init(), fetchWeekPlantSupply.pending("r", arg(true))).weekLoading).toBe(false);
  });

  it("fulfilled maps payload to { graph, from, to, days } (drops `changed`)", () => {
    const payload = { graph: "category" as SupplyGraph, from: "2026-11-02", to: "2026-11-08", days: [], changed: true };
    let s = reducer(init(), fetchWeekPlantSupply.pending("r", arg(false)));
    s = reducer(s, fetchWeekPlantSupply.fulfilled(payload, "r", arg(false)));
    expect(s.week).toEqual({ graph: "category", from: "2026-11-02", to: "2026-11-08", days: [] });
  });

  it("ignores a stale fulfilled", () => {
    let s = reducer(init(), fetchWeekPlantSupply.pending("rNEW", arg(false)));
    s = reducer(s, fetchWeekPlantSupply.fulfilled(sentinel("x"), "rOLD", arg(false)));
    expect(s.week).toBeNull();
  });

  it("rejected sets the fallback error (data not nulled)", () => {
    let s = reducer(init(), fetchWeekPlantSupply.pending("r", arg(false)));
    s = reducer(s, fetchWeekPlantSupply.rejected(new Error(""), "r", arg(false)));
    expect(s.weekError).toBe("Failed to load plant supply");
  });
});

describe("supply reducer — fetchAvgSupply (always-loading, null-on-reject)", () => {
  const arg = { from_date: "2026-11-02", to_date: "2026-11-08", group_by: "category" as SupplyGraph };

  it("fulfilled stores the payload", () => {
    const payload = sentinel<AvgSupply>("avg");
    let s = reducer(init(), fetchAvgSupply.pending("r", arg));
    s = reducer(s, fetchAvgSupply.fulfilled(payload, "r", arg));
    expect(s.avg).toBe(payload);
    expect(s.avgLoading).toBe(false);
  });

  it("rejected nulls avg and sets its own fallback", () => {
    let s = reducer(init(), fetchAvgSupply.pending("r", arg));
    s = reducer(s, fetchAvgSupply.rejected(new Error(""), "r", arg));
    expect(s.avg).toBeNull();
    expect(s.avgError).toBe("Failed to load average supply");
  });
});

describe("supply reducer — fetchPeriodAvgSupply (error only when not sync)", () => {
  const arg = (sync?: boolean) => ({ data_id: 102120, from_date: "2026-11-01", to_date: "2026-11-30", sync });

  it("a non-sync reject sets periodError", () => {
    let s = reducer(init(), fetchPeriodAvgSupply.pending("r", arg(false)));
    s = reducer(s, fetchPeriodAvgSupply.rejected(new Error("boom"), "r", arg(false)));
    expect(s.periodError).toBe("boom");
    expect(s.periodLoading).toBe(false);
  });

  it("a sync reject clears loading but leaves periodError untouched", () => {
    let s = reducer(init(), fetchPeriodAvgSupply.pending("r", arg(true)));
    s = reducer(s, fetchPeriodAvgSupply.rejected(new Error("boom"), "r", arg(true)));
    expect(s.periodError).toBeNull();
    expect(s.periodLoading).toBe(false);
  });
});
