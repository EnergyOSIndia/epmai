import { useCallback, useEffect, useState } from "react";
import BASE_URL from "../../BASE_URL";
import { authFetch } from "@/lib/auth";
import { cachedJson } from "@/lib/idbCache";
import { stateParam } from "@/lib/locations";

/** demand-analytics/Long-Term (Long term horizon): actual demand of every year (2021 → this year) — each year's peak and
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
  "peak_Demand & lowest_demand"?: { year: number; peak_demand: number; lowest_demand: number }[];
  monthly_average_demand?: { month: string; demand: Record<string, number | null> }[];
  load_curve?: { block: number; time: string; demand: Record<string, number | null> }[];
  seasonal_average_demand?: ({ year: number } & Record<string, number | null>)[];
  growth?: { period: string; months: ({ month: string; change_percent: number | null } & Record<string, number | string | null>)[] }[];
};

async function loadLongTerm(): Promise<LongTermDemandAnalytics> {
  const q = new URLSearchParams({ state: await stateParam() });
  const res = await authFetch(`${BASE_URL}demand-analytics/Long-Term?${q.toString()}`, { headers: { accept: "*/*" } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`.trim());
  const r = (await res.json()) as Raw;
  return {
    state: r.state, years: r.years ?? [], dataFrom: r.data_from, dataTill: r.data_till,
    peaks: (r["peak_Demand & lowest_demand"] ?? []).map((x) => ({ year: x.year, peak: x.peak_demand, lowest: x.lowest_demand })),
    monthly: (r.monthly_average_demand ?? []).map((x) => ({ month: x.month, byYear: x.demand ?? {} })),
    loadCurve: (r.load_curve ?? []).map((x) => ({ block: x.block, time: x.time, byYear: x.demand ?? {} })),
    seasons: (r.seasonal_average_demand ?? []).map(({ year, ...rest }) => ({ year, bySeason: rest as Record<string, number | null> })),
    growth: (r.growth ?? []).map((g) => {
      const [from, to] = g.period.split("-");
      return {
        period: g.period, from, to,
        months: g.months.map((m) => ({
          month: m.month, a: (m[from] as number | null) ?? null, b: (m[to] as number | null) ?? null, pct: m.change_percent ?? null,
          status: m.status === "surplus" || m.status === "deficit" ? m.status : null,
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
      const { value, changed } = await cachedJson("demand-analytics-longterm-v1", loadLongTerm, sync);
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
