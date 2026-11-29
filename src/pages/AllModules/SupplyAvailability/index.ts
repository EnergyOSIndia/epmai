import type { ModulePages } from "../types";
import { makeHorizonPage, makeOverviewPage } from "../shared/pageFactories";
import { SupplyAvailabilityDayAhead, SupplyAvailabilityDayAheadModule, SupplyAvailabilityIntraDayPlan, SupplyAvailabilityRealTimePlan } from "./SupplyAvailabilityDayAhead";
import { SupplyAvailabilityWeekAhead, SupplyAvailabilityWeekAheadModule } from "./SupplyAvailabilityWeekAhead";
import { SupplyAvailabilityMonthAhead, SupplyAvailabilityMonthAheadModule } from "./SupplyAvailabilityMonthAhead";
import { SupplyAvailabilityYearAhead, SupplyAvailabilityYearAheadModule } from "./SupplyAvailabilityYearAhead";
import { SupplyAvailabilityLongTerm, SupplyAvailabilityLongTermModule } from "./SupplyAvailabilityLongTerm";

/** Every Supply Availability page: Overview plus one per horizon (Plan = Planning horizon, Module = All modules). */
export const SUPPLY_AVAILABILITY_PAGES: ModulePages = {
  Overview: makeOverviewPage("supply"),
  horizons: {
    // Planning horizon Real-time / Intra-day: the Day-ahead page (today up to the current block /
    // yesterday–tomorrow). All modules keeps the generic chart page.
    dr: { Plan: SupplyAvailabilityRealTimePlan, Module: makeHorizonPage("supply", "dr") },
    id: { Plan: SupplyAvailabilityIntraDayPlan, Module: makeHorizonPage("supply", "id") },
    da: { Plan: SupplyAvailabilityDayAhead, Module: SupplyAvailabilityDayAheadModule },
    wk: { Plan: SupplyAvailabilityWeekAhead, Module: SupplyAvailabilityWeekAheadModule },
    mo: { Plan: SupplyAvailabilityMonthAhead, Module: SupplyAvailabilityMonthAheadModule },
    yr: { Plan: SupplyAvailabilityYearAhead, Module: SupplyAvailabilityYearAheadModule },
    lt: { Plan: SupplyAvailabilityLongTerm, Module: SupplyAvailabilityLongTermModule },
  },
};
