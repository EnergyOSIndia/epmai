// GET /forecast-graph (formerly /price-forecast-graph): stored RTM / DAM / GDAM / HPDAM forecasts with actuals, block wise
// (IEX only for now). data_id 102100 = intra-day (today up to the current block), 102110 = day-ahead,
// 102120 = week-ahead (DAM, up to the Sunday of next week), 102130 = month-ahead (DAM, up to the end of
// next month). A request covers at most 31 days.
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

export async function fetchPriceForecastGraph(date: string, dataId: 102100 | 102110 | 102120 | 102130, exchange = "IEX", toDate = date): Promise<PriceForecastGraph> {
  const q = new URLSearchParams({ from_date: date, to_date: toDate, data_id: String(dataId), exchange });
  // The backend has switched this route between forecast-graph and price-forecast-graph several times:
  // try one, and the other on a 404.
  const get = (path: string) => authFetch(`${BASE_URL}${path}?${q.toString()}`, { headers: { accept: "application/json" } });
  let res = await get("forecast-graph");
  if (res.status === 404) res = await get("price-forecast-graph");
  if (!res.ok) throw new Error(await readApiError(res, `Failed to load the price forecast (${res.status})`));
  return res.json();
}
