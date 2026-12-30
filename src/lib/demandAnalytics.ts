import { useCallback, useEffect, useState } from "react";
import BASE_URL from "../../BASE_URL";
import { authFetch } from "@/lib/auth";
import { cachedJson } from "@/lib/idbCache";
import { stateParam } from "@/lib/locations";

/** demand-analytics/long-term (Long term horizon): actual demand of every year (2021 → this year) — each year's peak and
 *  lowest, the monthly average and the 96-block load curve per year, each season's average per year,
 *  and month-by-month growth between consecutive years. */
export type LongTermDemandAnalytics = {
  state: string;
  years: number[];
  dataFrom: string;
  dataTill: string;
  peaks: { year: number; peak: number; lowest: number }[];
  /** 12 months (Jan … Dec): each year's average demand that month. */
  monthly: { month: string; byYear: Record<string, number | null> }[];
  /** 96 blocks: each year's average demand in that block. */
  loadCurve: { block: number; time: string; byYear: Record<string, number | null> }[];
  /** One row per year: the season names → average demand. */
  seasons: { year: number; bySeason: Record<string, number | null> }[];
  /** Year pairs ("2025-2026"): each month's two values and the change in %. */
  growth: { period: string; from: string; to: string; months: { month: string; a: number | null; b: number | null; pct: number | null; status: "surplus" | "deficit" | null }[] }[];
};

type Raw = {
  state: string; years: number[]; data_from: string; data_till: string;
  // The key's spelling changed over time ("peak_Demand & lowest_demand" → "peak_demand & lowest_demand" →
  // "peak_lowest_demand"): read any.
  peak_lowest_demand?: { year: number; peak_demand: number; lowest_demand: number }[];
  "peak_demand & lowest_demand"?: { year: number; peak_demand: number; lowest_demand: number }[];
  "peak_Demand & lowest_demand"?: { year: number; peak_demand: number; lowest_demand: number }[];
  monthly_average_demand?: { month: string; demand: Record<string, number | null> }[];
  load_curve?: { block: number; time: string; demand: Record<string, number | null> }[];
  seasonal_average_demand?: ({ year: number } & Record<string, number | null>)[];
  // Each month: both years' values and Surplus_percent or Deficit_percent (older answers had
  // change_percent + status instead; both are read).
  growth?: { period: string; months: ({ month: string; change_percent?: number | null; Surplus_percent?: number | null; Deficit_percent?: number | null } & Record<string, number | string | null | undefined>)[] }[];
};

async function loadLongTerm(): Promise<LongTermDemandAnalytics> {
  const q = new URLSearchParams({ state: await stateParam() });
  const res = await authFetch(`${BASE_URL}demand-analytics/long-term?${q.toString()}`, { headers: { accept: "*/*" } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`.trim());
  const r = (await res.json()) as Raw;
  return {
    state: r.state, years: r.years ?? [], dataFrom: r.data_from, dataTill: r.data_till,
    peaks: (r.peak_lowest_demand ?? r["peak_demand & lowest_demand"] ?? r["peak_Demand & lowest_demand"] ?? []).map((x) => ({ year: x.year, peak: x.peak_demand, lowest: x.lowest_demand })),
    monthly: (r.monthly_average_demand ?? []).map((x) => ({ month: x.month, byYear: x.demand ?? {} })),
    loadCurve: (r.load_curve ?? []).map((x) => ({ block: x.block, time: x.time, byYear: x.demand ?? {} })),
    seasons: (r.seasonal_average_demand ?? []).map(({ year, ...rest }) => ({ year, bySeason: rest as Record<string, number | null> })),
    growth: (r.growth ?? []).map((g) => {
      const [from, to] = g.period.split("-");
      return {
        period: g.period, from, to,
        months: g.months.map((m) => ({
          month: m.month, a: (m[from] as number | null) ?? null, b: (m[to] as number | null) ?? null,
          pct: m.Surplus_percent ?? m.Deficit_percent ?? m.change_percent ?? null,
          status: m.Surplus_percent != null ? "surplus" as const : m.Deficit_percent != null ? "deficit" as const
            : m.status === "surplus" || m.status === "deficit" ? m.status : null,
        })),
      };
    }),
  };
}

/** The Long-term analytics, cached in IndexedDB; `sync()` re-checks the API (true when it changed). */
export function useLongTermDemandAnalytics(enabled: boolean) {
  const [data, setData] = useState<LongTermDemandAnalytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const run = useCallback(async (sync: boolean) => {
    setLoading(!sync); setError(null);
    try {
      const { value, changed } = await cachedJson("demand-analytics-longterm-v4", loadLongTerm, sync);
      setData(value);
      return changed;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { if (enabled) void run(false); }, [enabled, run]);
  return { data, error, loading, sync: () => run(true) };
}

/** demand-analytics/year-ahead?year= (Year ahead horizon): actual demand of one year, month by month —
 *  each month's peak and lowest, each month's average, the 96-block load curve per month, each
 *  season's average (with its months), and the change from one month to the next. */
export type YearAheadDemandAnalytics = {
  state: string;
  year: number;
  today: string;
  /** 12 months (January … December), in the API's order. */
  peaks: { month: string; peak: number | null; lowest: number | null }[];
  monthly: { month: string; demand: number | null }[];
  /** 96 blocks: each month's average demand in that block. */
  loadCurve: { block: number; time: string; byMonth: Record<string, number | null> }[];
  seasons: { name: string; months: string[]; demand: number | null }[];
  /** "Jan-Feb" …: the two months' values and the API's Surplus_percent / Deficit_percent. */
  growth: { period: string; from: string; to: string; a: number | null; b: number | null; pct: number | null; status: "surplus" | "deficit" | null }[];
};

type RawYear = {
  state: string; year: number; today: string;
  "peak_demand & lowest_demand"?: Record<string, { peak_demand: number | null; lowest_demand: number | null }>;
  monthly_average_demand?: { month: string; demand: number | null }[];
  load_curve?: { block: number; time: string; months: Record<string, { demand: number | null }> }[];
  seasonal_average_demand?: Record<string, { months: string[]; demand: number | null }>;
  growth?: Record<string, Record<string, number | null>>;
};

async function loadYearAhead(year: number): Promise<YearAheadDemandAnalytics> {
  const q = new URLSearchParams({ state: await stateParam(), year: String(year) });
  const res = await authFetch(`${BASE_URL}demand-analytics/year-ahead?${q.toString()}`, { headers: { accept: "*/*" } });
  if (!res.ok) {
    // The API explains a missing year ("No actual demand is stored … in 2020", "2027 has no actual demand yet").
    let msg = `${res.status} ${res.statusText}`.trim();
    try { const b = await res.json(); msg = b?.detail?.message ?? msg; } catch { /* keep status */ }
    throw new Error(msg);
  }
  const r = (await res.json()) as RawYear;
  return {
    state: r.state, year: r.year, today: r.today,
    peaks: Object.entries(r["peak_demand & lowest_demand"] ?? {}).map(([month, v]) => ({ month, peak: v?.peak_demand ?? null, lowest: v?.lowest_demand ?? null })),
    monthly: (r.monthly_average_demand ?? []).map((x) => ({ month: x.month, demand: x.demand ?? null })),
    loadCurve: (r.load_curve ?? []).map((x) => ({
      block: x.block, time: x.time,
      byMonth: Object.fromEntries(Object.entries(x.months ?? {}).map(([m, v]) => [m, v?.demand ?? null])),
    })),
    seasons: Object.entries(r.seasonal_average_demand ?? {}).map(([name, v]) => ({ name, months: v?.months ?? [], demand: v?.demand ?? null })),
    growth: Object.entries(r.growth ?? {}).map(([period, v]) => {
      const [from, to] = period.split("-");
      const surplus = v?.Surplus_percent, deficit = v?.Deficit_percent;
      return {
        period, from, to, a: v?.[from] ?? null, b: v?.[to] ?? null,
        pct: surplus ?? deficit ?? null,
        status: surplus != null ? "surplus" as const : deficit != null ? "deficit" as const : null,
      };
    }),
  };
}

/** One year's analytics (cached in IndexedDB per year); `sync()` re-checks the API. */
export function useYearAheadDemandAnalytics(enabled: boolean, year: number) {
  const [data, setData] = useState<YearAheadDemandAnalytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const run = useCallback(async (sync: boolean) => {
    setLoading(!sync); setError(null);
    if (!sync) setData(null);
    try {
      const { value, changed } = await cachedJson(`demand-analytics-year-v3:${year}`, () => loadYearAhead(year), sync);
      setData(value);
      return changed;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally { setLoading(false); }
  }, [year]);
  useEffect(() => { if (enabled) void run(false); }, [enabled, run]);
  return { data, error, loading, sync: () => run(true) };
}

/** demand-analytics/long-term/total-demand: actual demand per month or per season, as the sum or the
 *  average the API works out, for every year (choose_year=ALL) or one year. */
export type TotalDemandBy = "month" | "season";
export type TotalDemandType = "sum" | "average";
export type LongTermTotalDemand = {
  years: number[];
  by: TotalDemandBy;
  type: TotalDemandType;
  /** "ALL" or a year. */
  year: string;
  /** One group per month / season: each year's value. */
  groups: { name: string; byYear: Record<string, number | null> }[];
};

async function loadTotalDemand(by: TotalDemandBy, type: TotalDemandType, year: string): Promise<LongTermTotalDemand> {
  const q = new URLSearchParams({ state: await stateParam(), choose_year: year, demand_type: by, data_type: type });
  const res = await authFetch(`${BASE_URL}demand-analytics/long-term/total-demand?${q.toString()}`, { headers: { accept: "*/*" } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`.trim());
  // ALL: demand is { year: value }; one year: demand is that year's value.
  const r = (await res.json()) as { years?: number[]; data?: { month?: string; season?: string; demand: Record<string, number | null> | number | null }[] };
  const years = r.years ?? [];
  return {
    years, by, type, year,
    groups: (r.data ?? []).map((x) => ({
      name: x.month ?? x.season ?? "",
      byYear: x.demand != null && typeof x.demand === "object" ? x.demand : { [String(years[0] ?? year)]: x.demand ?? null },
    })),
  };
}

/** The total-demand breakdown for the picked grouping and measure, cached in IndexedDB per pick. */
export function useLongTermTotalDemand(by: TotalDemandBy, type: TotalDemandType, year: string) {
  const [data, setData] = useState<LongTermTotalDemand | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (sync: boolean) => {
    setError(null);
    try {
      const { value, changed } = await cachedJson(`demand-analytics-total-v2:${year}:${by}:${type}`, () => loadTotalDemand(by, type, year), sync);
      setData(value);
      return changed;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, [by, type, year]);
  useEffect(() => { void run(false); }, [run]);
  return { data: data && data.by === by && data.type === type && data.year === year ? data : null, error, sync: () => run(true) };
}
