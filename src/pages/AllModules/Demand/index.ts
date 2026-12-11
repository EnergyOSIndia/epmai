import { createElement } from "react";
import type { ModulePages } from "../types";
import { DemandPeriodForecast } from "@/components/dayahead/DemandPeriodForecast";
import { makeHorizonPage, makeOverviewPage } from "../shared/pageFactories";
import { DemandDayAhead, DemandDayAheadModule } from "./DemandDayAhead";
import { DemandWeekAhead, DemandWeekAheadModule } from "./DemandWeekAhead";
import { DemandMonthAhead, DemandMonthAheadModule } from "./DemandMonthAhead";
import { DemandYearAhead, DemandYearAheadModule } from "./DemandYearAhead";
import { DemandLongTermModule } from "./DemandLongTerm";

/** Every Demand page: Overview plus one per horizon (Plan = Planning horizon, Module = All modules). */
export const DEMAND_PAGES: ModulePages = {
  Overview: makeOverviewPage("demand"),
  horizons: {
    // Planning horizon Real-time / Intra-day: the Day-ahead Forecast page (today up to the current
    // block / yesterday–tomorrow). All modules keeps the generic chart page.
    dr: { Plan: () => createElement(DemandPeriodForecast, { kind: "realtime" }), Module: makeHorizonPage("demand", "dr") },
    id: { Plan: () => createElement(DemandPeriodForecast, { kind: "intraday" }), Module: makeHorizonPage("demand", "id") },
    da: { Plan: DemandDayAhead, Module: DemandDayAheadModule },
    wk: { Plan: DemandWeekAhead, Module: DemandWeekAheadModule },
    mo: { Plan: DemandMonthAhead, Module: DemandMonthAheadModule },
    yr: { Plan: DemandYearAhead, Module: DemandYearAheadModule },
    // Planning horizon Long term: the same average-day Forecast page (2026–2031 period); All modules
    // and Details keep the load-profile / box-plot grids.
    lt: { Plan: () => createElement(DemandPeriodForecast, { kind: "longterm" }), Module: DemandLongTermModule },
  },
};
