import type { ModulePages } from "../types";
import { makeHorizonPage, makeOverviewPage } from "../shared/pageFactories";
import { MarketIntelligenceDayAhead, MarketIntelligenceDayAheadModule } from "./MarketIntelligenceDayAhead";
import { MarketIntelligenceWeekAhead, MarketIntelligenceWeekAheadModule } from "./MarketIntelligenceWeekAhead";
import { MarketIntelligenceMonthAhead, MarketIntelligenceMonthAheadModule } from "./MarketIntelligenceMonthAhead";
import { MarketIntelligenceYearAhead, MarketIntelligenceYearAheadModule } from "./MarketIntelligenceYearAhead";
import { MarketIntelligenceLongTerm, MarketIntelligenceLongTermModule } from "./MarketIntelligenceLongTerm";

// Real-time: the generic chart page, same component for Planning horizon and All modules.
const miRealTime = makeHorizonPage("mi", "dr");

/** Every Market Intelligence page: Overview plus one per horizon (Plan = Planning horizon, Module = All modules). */
export const MARKET_INTELLIGENCE_PAGES: ModulePages = {
  Overview: makeOverviewPage("mi"),
  horizons: {
    dr: { Plan: miRealTime, Module: miRealTime },
    // Intra-day (Planning horizon): the same Market Detail page as Day-ahead. All modules keeps the generic chart page.
    id: { Plan: MarketIntelligenceDayAhead, Module: makeHorizonPage("mi", "id") },
    da: { Plan: MarketIntelligenceDayAhead, Module: MarketIntelligenceDayAheadModule },
    wk: { Plan: MarketIntelligenceWeekAhead, Module: MarketIntelligenceWeekAheadModule },
    mo: { Plan: MarketIntelligenceMonthAhead, Module: MarketIntelligenceMonthAheadModule },
    yr: { Plan: MarketIntelligenceYearAhead, Module: MarketIntelligenceYearAheadModule },
    lt: { Plan: MarketIntelligenceLongTerm, Module: MarketIntelligenceLongTermModule },
  },
};
