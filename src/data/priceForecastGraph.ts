// GET /price-forecast-graph: stored RTM / DAM / GDAM / HPDAM forecasts with actuals, block wise
// (IEX only for now). data_id 102100 = intra-day (today up to the current block), 102110 = day-ahead.
import BASE_URL from "../../BASE_URL";
import { authFetch, readApiError } from "@/lib/auth";

export type PfMarket = "RTM" | "DAM" | "GDAM" | "HPDAM";

/** One block: forecast, actual and MAPE of MCP, MCV, purchase bid (Buy) and sell bid (Sell). */
export interface PfBlock {
  Block: number; time_range: string;
  mcp: number | null; actual_mcp: number | null; mcp_mape: number | null;
  mcv: number | null; actual_mcv: number | null; mcv_mape: number | null;
  pb: number | null; actual_pb: number | null; pb_mape: number | null;
  sb: number | null; actual_sb: number | null; sb_mape: number | null;
}
export interface PfAverage { Forecasted: number | null; Actual: number | null; Mape: number | null }
export interface PfMarketGraph {
  Market: PfMarket;
  dates: { Date: string; average: Partial<Record<"Average MCP" | "Average MCV" | "Average PB" | "Average SB", PfAverage>>; blocks: PfBlock[] }[];
}
export interface PriceForecastGraph {
  data_id: number; data_type: string; exchange: string; from_date: string; to_date: string;
  today: string; current_block: number | null;
  iex_graph: PfMarketGraph[];
}

export async function fetchPriceForecastGraph(date: string, dataId: 102100 | 102110, exchange = "IEX"): Promise<PriceForecastGraph> {
  const q = new URLSearchParams({ from_date: date, to_date: date, data_id: String(dataId), exchange });
  const res = await authFetch(`${BASE_URL}price-forecast-graph?${q.toString()}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(await readApiError(res, `Failed to load the price forecast (${res.status})`));
  return res.json();
}
