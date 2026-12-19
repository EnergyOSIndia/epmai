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

/** The horizons: 102100 Intra-day, 102110 Day ahead (one row of 96 blocks per day), 102120 Week ahead
 *  (Mon–Sun), 102130 Month ahead, 102140 Year ahead (one averaged row, see fetchPeriodOverview). */
export type OverviewDataId = 102100 | 102110 | 102120 | 102130 | 102140;

/** All three for a day / week / month, in parallel. */
export async function fetchMarketOverview(from: string, to: string = from, dataId: OverviewDataId = 102100): Promise<MarketOverview> {
  const q = { from_date: from, to_date: to, data_id: String(dataId) };
  const [weather, demandSupply, marketWatch] = await Promise.all([
    get<OvWeather>("weather", q),
    get<OvDemandSupply>("demand-supply", q),
    get<OvMarketWatch>("market-watch", q),
  ]);
  return { weather, demandSupply, marketWatch };
}

/* ── Week / Month / Year ahead: the period's average day ──────────────────────────────────────── */

/** The period's row meta at Week / Month / Year: "W26-51", its dates, how many days have actuals
 *  (demand-supply / weather) and the last of them (null when the period has not started). */
export interface OvPeriodMeta { period?: string; period_from?: string; period_to?: string; days_with_data?: number; data_till?: string | null }

/** Week (102120) / Month (102130) / Year (102140) ahead: each route returns ONE averaged entry of 96
 *  blocks for exactly one ISO week / calendar month / calendar year (actual data so far; future
 *  periods carry only the forecast demand). Dated `from` so the page reads it like a single day. */
export async function fetchPeriodOverview(from: string, to: string, dataId: 102120 | 102130 | 102140): Promise<MarketOverview> {
  const q = { from_date: from, to_date: to, data_id: String(dataId) };
  const [weather, demandSupply, marketWatch] = await Promise.all([
    get<OvWeather>("weather", q),
    get<OvDemandSupply>("demand-supply", q),
    get<OvMarketWatch>("market-watch", q),
  ]);
  const one = <T extends object>(rows: T[]) => rows.slice(0, 1).map((r) => ({ ...r, date: from }));
  return {
    weather: { ...weather, data: one(weather.data) },
    demandSupply: { ...demandSupply, current_block: null, data: one(demandSupply.data) },
    marketWatch: { ...marketWatch, data: one(marketWatch.data), market_snapshot: one(marketWatch.market_snapshot) },
  };
}

// Names for the weather location codes (Madhya Pradesh cities and the Puducherry regions).
const PLACE: Record<string, string> = {
  BH_AL: "Bhopal", CH_WRA: "Chhindwara", DH_R: "Dhar", GW_R: "Gwalior", ID_RE: "Indore", JB_L: "Jabalpur",
  RW_A: "Rewa", SG_R: "Sagar", ST_N: "Satna", UJ_AIN: "Ujjain",
  PU_CAP: "Puducherry", KAR_KAL: "Karaikal", MAH_: "Mahe", YA_M: "Yanam", OZHU_UH: "Ozhukarai",
};
export const placeOf = (code: string) => PLACE[code] ?? code;
