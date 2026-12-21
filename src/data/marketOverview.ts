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
import { idbDeletePrefix } from "@/lib/idbCache";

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
  supply: N; actual_demand: N;
  /** Only on /remaining (forecasted_demand); demand-supply itself sends actual values only. */
  forecasted_demand?: N; rostering: N; surplus: N; deficit: N;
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

/* ── /remaining: every value is named forecasted_* (forecasted_supply, forecasted_rtm_buy …, and in the
 *    snapshot forecasted_buy …); read back into the plain names the page uses. No actual demand. ── */
type Raw = Record<string, unknown>;
const fv = (b: Raw | null | undefined, k: string): N => ((b?.[`forecasted_${k}`] ?? b?.[k] ?? null) as N);

function fromRemainingDs(ds: OvDemandSupply): OvDemandSupply {
  return {
    ...ds,
    data: ds.data.map((row) => ({
      ...row,
      blocks: (row.blocks as unknown as Raw[]).map((b) => ({
        block: b.block as number, time: b.time as string,
        rtm_buy: fv(b, "rtm_buy"), rtm_sell: fv(b, "rtm_sell"), dam_buy: fv(b, "dam_buy"), dam_sell: fv(b, "dam_sell"),
        supply: fv(b, "supply"), actual_demand: null, forecasted_demand: fv(b, "demand"), rostering: fv(b, "rostering"),
        surplus: fv(b, "surplus"), deficit: fv(b, "deficit"),
      })),
    })),
  };
}

function fromRemainingMw(mw: OvMarketWatch): OvMarketWatch {
  const side = (s: Raw | undefined): OvSide => ({ buy: fv(s, "buy"), sell: fv(s, "sell"), mcp: fv(s, "mcp"), mcv: fv(s, "mcv") });
  return {
    ...mw,
    data: mw.data.map((row) => ({
      ...row,
      blocks: (row.blocks as unknown as Raw[]).map((b) => ({
        block: b.block as number, time: b.time as string,
        dam_mcp: fv(b, "dam_mcp"), dam_mcv: fv(b, "dam_mcv"), rtm_mcp: fv(b, "rtm_mcp"), rtm_mcv: fv(b, "rtm_mcv"),
      })),
    })),
    market_snapshot: mw.market_snapshot.map((row) => ({
      ...row,
      blocks: (row.blocks as unknown as Raw[]).map((b) => {
        const dam = b.dam as Record<string, Raw> | undefined, rtm = b.rtm as Record<string, Raw> | undefined;
        return { block: b.block as number, time: b.time as string, dam: { central: side(dam?.central), state: side(dam?.state) }, rtm: { central: side(rtm?.central), state: side(rtm?.state) } };
      }),
    })),
  };
}

/* ── Week / Month / Year ahead: the period's average day ──────────────────────────────────────── */

/** The period's row meta at Week / Month / Year: "W26-51", its dates, how many days have actuals
 *  (demand-supply / weather) and the last of them (null when the period has not started). */
export interface OvPeriodMeta {
  period?: string; period_from?: string; period_to?: string; days_with_data?: number; data_from?: string | null; data_till?: string | null;
  /** /remaining only: tomorrow (or the period's first day) .. its last day. */
  remaining_from?: string | null; remaining_to?: string | null; remaining_days?: number;
}

/** Which days a Week / Month / Year average covers: the days so far (actuals; the default) or the
 *  days still to come (tomorrow .. end of the period, from the forecasts — the /remaining routes). */
export type PeriodView = "sofar" | "remaining";

/** Week (102120) / Month (102130) / Year (102140) ahead: each route returns ONE averaged entry of 96
 *  blocks for exactly one ISO week / calendar month / calendar year (actual data so far; future
 *  periods carry only the forecast demand). Dated `from` so the page reads it like a single day. */
export async function fetchPeriodOverview(from: string, to: string, dataId: 102120 | 102130 | 102140, view: PeriodView = "sofar"): Promise<MarketOverview> {
  const q = { from_date: from, to_date: to, data_id: String(dataId) };
  // Remaining days: demand-supply / market-watch from their /remaining routes (forecast supply, demand
  // and prices for tomorrow .. the period's end); weather has no such route, so it stays the days so far.
  const rest = view === "remaining" ? "/remaining" : "";
  const [weather, demandSupply, marketWatch] = await Promise.all([
    get<OvWeather>("weather", q),
    get<OvDemandSupply>(`demand-supply${rest}`, q),
    get<OvMarketWatch>(`market-watch${rest}`, q),
  ]);
  // Only what each route returns: days so far as they come (demand-supply has actuals only, no
  // forecast demand); remaining days with their forecasted_* fields read back into the usual names.
  const ds = view === "remaining" ? fromRemainingDs(demandSupply) : demandSupply;
  const mw = view === "remaining" ? fromRemainingMw(marketWatch) : marketWatch;
  const one = <T extends object>(rows: T[]) => rows.slice(0, 1).map((r) => ({ ...r, date: from }));
  return {
    weather: { ...weather, data: one(weather.data) },
    demandSupply: { ...ds, current_block: null, data: one(ds.data) },
    marketWatch: { ...mw, data: one(mw.data), market_snapshot: one(mw.market_snapshot) },
  };
}

/** The overview's IndexedDB key prefix. Bump it when the APIs change shape: purgeOldOverviewCache()
 *  then drops every copy saved under an older prefix, so nothing the APIs no longer send is shown. */
export const OVERVIEW_CACHE = "market-overview-v3";
const OLD_CACHE_PREFIXES = ["market-overview:", "market-overview-period", "market-overview-avg", "market-overview-v2"];
export const purgeOldOverviewCache = () => Promise.all(OLD_CACHE_PREFIXES.map((p) => idbDeletePrefix(p))).then(() => undefined);

// Names for the weather location codes (Madhya Pradesh cities and the Puducherry regions).
const PLACE: Record<string, string> = {
  BH_AL: "Bhopal", CH_WRA: "Chhindwara", DH_R: "Dhar", GW_R: "Gwalior", ID_RE: "Indore", JB_L: "Jabalpur",
  RW_A: "Rewa", SG_R: "Sagar", ST_N: "Satna", UJ_AIN: "Ujjain",
  PU_CAP: "Puducherry", KAR_KAL: "Karaikal", MAH_: "Mahe", YA_M: "Yanam", OZHU_UH: "Ozhukarai",
};
export const placeOf = (code: string) => PLACE[code] ?? code;
