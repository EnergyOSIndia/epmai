import type { ModulePages } from "../types";
import { makeHorizonPage, makeOverviewPage } from "../shared/pageFactories";
import { OptimizationSchedulingMonthAhead, OptimizationSchedulingMonthAheadModule } from "./OptimizationSchedulingMonthAhead";
import { OptimizationSchedulingLongTerm, OptimizationSchedulingLongTermModule } from "./OptimizationSchedulingLongTerm";

// Generic chart horizons — same component for Planning horizon and All modules.
const optDr = makeHorizonPage("opt", "dr");
const optId = makeHorizonPage("opt", "id");
const optDa = makeHorizonPage("opt", "da");
const optWk = makeHorizonPage("opt", "wk");
const optYr = makeHorizonPage("opt", "yr");

/** Every Optimization & Scheduling page: Overview plus one per horizon (Plan = Planning horizon, Module = All modules). */
export const OPTIMIZATION_SCHEDULING_PAGES: ModulePages = {
  Overview: makeOverviewPage("opt"),
  horizons: {
    dr: { Plan: optDr, Module: optDr },
    id: { Plan: optId, Module: optId },
    da: { Plan: optDa, Module: optDa },
    wk: { Plan: optWk, Module: optWk },
    mo: { Plan: OptimizationSchedulingMonthAhead, Module: OptimizationSchedulingMonthAheadModule },
    yr: { Plan: optYr, Module: optYr },
    lt: { Plan: OptimizationSchedulingLongTerm, Module: OptimizationSchedulingLongTermModule },
  },
};
