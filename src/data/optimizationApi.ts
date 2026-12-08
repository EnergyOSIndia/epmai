import BASE_URL from "../../BASE_URL";
import { authFetch } from "@/lib/auth";

export type OptMethod = "milp" | "iterative";
export type HorizonId = "dr" | "id" | "da" | "wk" | "mo" | "yr" | "lt";

export interface OptPlantResult {
  name: string; category: string; technology: string;
  rate_rs_kwh: number; rate_rs_mwh: number;
  dc_avg_mw: number; scheduled_mw: number;
  curtailed_mwh: number; saving_rs: number;
  decision: string; must_run: boolean;
  is_hydro?: boolean;
  dc_blocks?: number[]; sg_blocks?: number[]; sg_actual_blocks?: number[];
}

export interface OptApiResponse {
  status: string; method: string; runtime_s: number;
  horizon?: string; start_block?: number; num_blocks?: number;
  n_plants: number; plants_on: number;
  baseline_cost_rs: number; optimized_cost_rs: number;
  saving_rs: number; saving_lakh: number; saving_cr: number;
  demand: number[]; gap: number[]; buy: number[]; sell: number[];
  buy_mu: number; sell_mu: number;
  exchange: number[]; exchange_cost_rs: number;
  plants: OptPlantResult[];
  marginal_plant: OptPlantResult | null;
  date: string; location_id: number | null;
  milp_error?: string; error?: string;
}

let _method: OptMethod = "iterative";
let _cache: Record<string, OptApiResponse> = {};
let _listeners: (() => void)[] = [];

export const getOptMethod = () => _method;
export const setOptMethod = (m: OptMethod) => { _method = m; _cache = {}; _listeners.forEach(fn => fn()); };
export const onMethodChange = (fn: () => void) => { _listeners.push(fn); return () => { _listeners = _listeners.filter(f => f !== fn); }; };

// The optimization API lives on the same server as the rest (BASE_URL) and needs the login token
// (authFetch); VITE_OPTIMIZATION_API_BASE can still point it elsewhere.
const OPT_BASE = (import.meta.env.VITE_OPTIMIZATION_API_BASE || `${BASE_URL}optimization`).replace(/\/$/, "");

// The date to optimise: the last day the backend has data for (milp/config → date_range.to),
// fetched once; VITE_OPTIMIZATION_DATA_DATE overrides it.
const FALLBACK_DATE = "2026-08-31";
let _dataDate: string = import.meta.env.VITE_OPTIMIZATION_DATA_DATE || "";
let _datePromise: Promise<string> | null = null;

function ensureDataDate(): Promise<string> {
  if (_dataDate) return Promise.resolve(_dataDate);
  if (!_datePromise) {
    _datePromise = (async () => {
      try {
        const res = await authFetch(`${OPT_BASE}/milp/config`, { headers: { accept: "application/json" } });
        if (res.ok) {
          const to = (await res.json())?.date_range?.to;
          if (typeof to === "string" && to.length >= 10) _dataDate = to.slice(0, 10);
        }
      } catch { /* fall back below */ }
      if (!_dataDate) _dataDate = FALLBACK_DATE;
      return _dataDate;
    })();
  }
  return _datePromise;
}

/** Our horizon → the API's (da | id | rt | wk): Real-time → rt (next 12 h), Intra-day → id (rest of
 *  the day), everything else → da (a full day). wk is left out until the backend has the weekly
 *  hydro budgets it needs. */
export function horizonToParams(tf: HorizonId): { horizon: string; target_date: string } {
  const hMap: Partial<Record<HorizonId, string>> = { dr: "rt", id: "id" };
  return { horizon: hMap[tf] ?? "da", target_date: _dataDate || FALLBACK_DATE };
}

const _inflight = new Map<string, Promise<OptApiResponse>>();

export async function fetchOptimization(tf: HorizonId = "da", method?: OptMethod, locationId?: number): Promise<OptApiResponse> {
  const m = method ?? _method;
  await ensureDataDate();
  const { target_date, horizon } = horizonToParams(tf);
  const key = `${m}:${target_date}:${horizon}`;
  if (_cache[key]) return _cache[key];
  // The tab panel and the plant cards ask at the same time: one request between them.
  const reqKey = `${key}:${locationId ?? ""}`;
  const pending = _inflight.get(reqKey);
  if (pending) return pending;

  const params = new URLSearchParams({ target_date, horizon, force: "false" });
  if (locationId != null) params.set("location_id", String(locationId));

  const req = (async () => {
    const res = await authFetch(`${OPT_BASE}/${m}/run?${params}`, { headers: { accept: "application/json" } });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(typeof err.detail === "string" ? err.detail : err.detail?.message ?? JSON.stringify(err.detail));
    }
    const data: OptApiResponse = await res.json();
    if (data.error) throw new Error(data.error);
    _cache[key] = data;
    return data;
  })().finally(() => { _inflight.delete(reqKey); });
  _inflight.set(reqKey, req);
  return req;
}

// ── RTM scheduling desk (GET /optimization/rtm-schedule, POST /optimization/rtm-schedule/run) ──
/** 96 blocks per array. Plant MW is the latest RTM run's dispatch; a block no run covers carries the
 *  plant's schedule (SG) and a null optimization_time. gap = SG supply − demand; final_gap = scheduled
 *  supply − demand (+ surplus to sell, − deficit to buy). */
export interface RtmDesk {
  ts_date: string; mode: "latest" | "run";
  demand: number[]; price_rs_mwh: number[];
  supply_sg: number[]; supply: number[]; gap: number[]; final_gap: number[];
  net_position: (number | null)[];
  categories: { category: string; mw: number[] }[];
  plants: { plant: string; category: string; rate_rs_mwh: number; mw: number[]; sg: number[]; optimization_time: (string | null)[] }[];
}

export interface RtmRunResult {
  optimization_time: string; status: string; start_state: string;
  from: { ts_date: string; block: number }; to: { ts_date: string; block: number };
  buy_mu: number; sell_mu: number; saving_rs: number;
  plants_moved: { plant: string; start_mw: number; end_mw: number }[];
}

async function optJson<T>(path: string, init?: RequestInit): Promise<T> {
  // Keep a caller's headers (e.g. content-type for a JSON body) next to accept.
  const res = await authFetch(`${OPT_BASE}${path}`, { ...init, headers: { accept: "application/json", ...(init?.headers as Record<string, string> | undefined) } });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(typeof err.detail === "string" ? err.detail : err.detail?.message ?? JSON.stringify(err.detail));
  }
  return (await res.json()) as T;
}

export async function fetchRtmDesk(date: string): Promise<RtmDesk> {
  const d = await optJson<Partial<RtmDesk>>(`/rtm-schedule?target_date=${date}`);
  // An older backend returns plant MW only; the desk needs the demand, price and supply arrays.
  if (!Array.isArray(d.demand) || !Array.isArray(d.final_gap) || !Array.isArray(d.categories)) {
    throw new Error("The RTM schedule API on this server is out of date (no demand / supply data); deploy the latest backend.");
  }
  return d as RtmDesk;
}
/** Runs the rolling RTM schedule now (from the next gate closure, today) and saves it. */
export const runRtmSchedule = () => optJson<RtmRunResult>("/rtm-schedule/run?save=true", { method: "POST" });

// ── RTM single bid (GET/POST /optimization/rtm-single-bid, POST …/withdraw) ──
export type BidSide = "Sell" | "Buy";
export interface RtmBidPlant { plant: string; category: string; rate_rs_mwh: number; bid: number[] }
export interface RtmSavedBid {
  revision: number; status: string; side: BidSide; prepared_by: string; prepared_at: string;
  qty: (number | null)[]; plants: RtmBidPlant[];
  forceful_buy: (number | null)[]; min_sell_price: (number | null)[];
  must_sell_pct: (number | null)[]; buffer_price: (number | null)[];
  reviewed_by: string | null; reviewed_at: string | null;
  /** e.g. "IEX-100_PXIL-0" */
  exchange_split: string | null;
}
/** 96 blocks. proposed = the final gap's surplus (Sell) or deficit (Buy); plants = the sell split,
 *  costliest plant first, each bid at its own rate. first_open_block (1-based) is null for a past date. */
export interface RtmSingleBid {
  ts_date: string; side: BidSide; first_open_block: number | null;
  demand: number[]; supply: number[]; gap: number[]; price_rs_mwh: number[];
  proposed: number[]; plants: RtmBidPlant[]; saved: RtmSavedBid | null;
  /** The desk's approved forecasted price where uploaded (market limit), else price_rs_mwh. */
  forecast_price_rs_mwh?: number[];
  market_limit?: RtmMarketLimit;
}

/** GET /optimization/market-limit: 96 values per field, null where no Approved upload. */
export interface RtmMarketLimit {
  ceiling_price: (number | null)[]; buffer_price: (number | null)[]; n_1: (number | null)[];
  noc_buy_mw: (number | null)[]; noc_sell_mw: (number | null)[]; forecasted_price: (number | null)[];
}

/** POST /optimization/market-limit/upload-csv: the desk's market-limit CSV (user-service m-limit columns). */
export const uploadMarketLimit = (file: File) => {
  const form = new FormData();
  form.append("file", file);
  return optJson<{ total_inserted: number }>("/market-limit/upload-csv", { method: "POST", body: form });
};
export const fetchRtmSingleBid = (date: string, side: BidSide) =>
  optJson<RtmSingleBid>(`/rtm-single-bid?target_date=${date}&side=${side}`);
/** Each map is block (1-96) → value. Saved as a new revision with status Pending. */
export interface RtmBidBody {
  qty: Record<number, number>;
  forceful_buy?: Record<number, number>; min_sell_price?: Record<number, number>;
  must_sell_pct?: Record<number, number>; buffer_price?: Record<number, number>;
  exclude_plants?: string[];
  /** Exchange -> % (adds up to 100); default IEX 100, PXIL 0. */
  exchange_split?: Record<string, number>;
}
export const saveRtmSingleBid = (date: string, side: BidSide, bid: RtmBidBody) =>
  authFetch(`${OPT_BASE}/rtm-single-bid`, {
    method: "POST", headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ target_date: date, side, ...bid }),
  }).then(async (res) => {
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail));
    }
    return (await res.json()) as RtmSavedBid;
  });
export const withdrawRtmSingleBid = (date: string) =>
  optJson<RtmSavedBid>(`/rtm-single-bid/withdraw?target_date=${date}`, { method: "POST" });
export const reviewRtmSingleBid = (date: string, decision: "Approved" | "Rejected") =>
  optJson<RtmSavedBid>(`/rtm-single-bid/review?target_date=${date}&decision=${decision}`, { method: "POST" });

export function getCachedApiResponse(tf: HorizonId = "da", method?: OptMethod): OptApiResponse | null {
  const m = method ?? _method;
  const { target_date, horizon } = horizonToParams(tf);
  return _cache[`${m}:${target_date}:${horizon}`] ?? null;
}
