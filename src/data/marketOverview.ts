// GET overview-Market-supply-routes/{weather, demand-supply, market-watch}: the Intra-day Overview
// (Management snapshot) data, 96 blocks a day.
//  - weather: per block, actual + forecasted demand and a weather reading for every location (code → reading).
//  - demand-supply: per block, IEX RTM / DAM buy & sell, supply, actual demand (up to now), forecasted
//    demand (after now), rostering, surplus / deficit (actual blocks only); plus the day's supply by
//    category and by technology, per block.
//  - market-watch: per block, IEX DAM / RTM MCP & MCV (RTM up to now), and the block snapshot
//    (DAM / RTM × central / state × buy / sell / MCP / MCV).
import BASE_URL from "../../BASE_URL";
import { authFetch, readApiError } from "@/lib/auth";

type N = number | null;

export interface OvWeatherReading {
  cloudCover: N; temperatureDewPoint: N; temperatureFeelsLike: N; temperature: N;
  windSpeed: N; windGust: N; relativeHumidity: N;
}
export interface OvWeather {
  from_date: string; to_date: string; data_id: number; forecast_type: string; location_id: string | null;
  data: { date: string; blocks: { block: number; time: string; actual_demand: N; forecasted_demand: N; weather: Record<string, OvWeatherReading | null> }[] }[];
}

export interface OvDsBlock {
  block: number; time: string;
  rtm_buy: N; rtm_sell: N; dam_buy: N; dam_sell: N;
  supply: N; actual_demand: N; forecasted_demand: N; rostering: N; surplus: N; deficit: N;
}
/** Per-block values keyed by the 0-based block index as a string ("0" … "95"). */
export type OvBlockValues = Record<string, N>;
export interface OvDemandSupply {
  from_date: string; to_date: string; data_id: number; today: string; current_block: number | null;
  data: { date: string; blocks: OvDsBlock[]; technology_detail: { category: { category: string; blocks: OvBlockValues }[]; technology: { technology: string; blocks: OvBlockValues }[] } }[];
}

export interface OvMwBlock { block: number; time: string; dam_mcp: N; dam_mcv: N; rtm_mcp: N; rtm_mcv: N }
export interface OvSide { buy: N; sell: N; mcp: N; mcv: N }
export interface OvSnapshotBlock { block: number; time: string; dam: { central: OvSide; state: OvSide }; rtm: { central: OvSide; state: OvSide } }
export interface OvMarketWatch {
  from_date: string; to_date: string; exchange: string;
  data: { date: string; blocks: OvMwBlock[] }[];
  market_snapshot: { date: string; blocks: OvSnapshotBlock[] }[];
}

export interface MarketOverview { weather: OvWeather; demandSupply: OvDemandSupply; marketWatch: OvMarketWatch }

async function get<T>(route: string, q: Record<string, string>): Promise<T> {
  const url = `${BASE_URL}overview-Market-supply-routes/${route}?${new URLSearchParams(q).toString()}`;
  const res = await authFetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(await readApiError(res, `Failed to load ${route} (${res.status})`));
  return res.json();
}

/** All three for one day (Intra-day: data_id 102100), in parallel. */
export async function fetchMarketOverview(date: string): Promise<MarketOverview> {
  const q = { from_date: date, to_date: date };
  const [weather, demandSupply, marketWatch] = await Promise.all([
    get<OvWeather>("weather", { ...q, data_id: "102100" }),
    get<OvDemandSupply>("demand-supply", { ...q, data_id: "102100" }),
    get<OvMarketWatch>("market-watch", q),
  ]);
  return { weather, demandSupply, marketWatch };
}

// Names for the weather location codes (Madhya Pradesh cities and the Puducherry regions).
const PLACE: Record<string, string> = {
  BH_AL: "Bhopal", CH_WRA: "Chhindwara", DH_R: "Dhar", GW_R: "Gwalior", ID_RE: "Indore", JB_L: "Jabalpur",
  RW_A: "Rewa", SG_R: "Sagar", ST_N: "Satna", UJ_AIN: "Ujjain",
  PU_CAP: "Puducherry", KAR_KAL: "Karaikal", MAH_: "Mahe", YA_M: "Yanam", OZHU_UH: "Ozhukarai",
};
export const placeOf = (code: string) => PLACE[code] ?? code;
