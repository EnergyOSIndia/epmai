// Season-wise Demand (Planning horizon → Year ahead / Long term → Demand, "Season wise"):
//  - the seasons:  period/seasons?year (a calendar year's G1 … G9) or period/season-by-date (Long term's
//    Nov – Oct year: G8, G9, then G1 … G7 of the next year)
//  - the forecast: mean-demand-forecast/season?period_code&year&location_id=10030 — one averaged
//    96-block day (System), with actual / MAPE / roastering / UDM over the season's days so far
//  - the weather:  weather/seasons?period_code&year&client_id — each location's average day
//    (seasons that have started only; a later one comes back with no locations).
import { useEffect, useMemo, useState } from "react";
import BASE_URL from "../../BASE_URL";
import { authFetch, readApiError } from "@/lib/auth";
import { stateParam } from "@/lib/locations";
import { errorRangesOf, toWeatherDay, todayIso, WEATHER_CLIENT_ID, type Weather, type WeatherDay } from "@/lib/dayahead";
import type { WeatherBlocks } from "@/store/features/demandTypes";
import type { MeanDemandData, MeanForecastLine } from "@/store/features/demandTypes";

export interface Season { code: string; name: string; year: number; from: string; to: string }
export const seasonKey = (s: Season) => `${s.code}-${s.year}`;
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "1 – 31 Dec 2026" / "1 Jan – 28 Feb 2027": a season's dates. */
export const seasonDates = (from: string, to: string) => {
  const [fy, fm, fd] = from.split("-").map(Number), [ty, tm, td] = to.split("-").map(Number);
  return fy === ty && fm === tm ? `${fd} – ${td} ${MON3[tm - 1]} ${ty}` : `${fd} ${MON3[fm - 1]}${fy === ty ? "" : ` ${fy}`} – ${td} ${MON3[tm - 1]} ${ty}`;
};

async function getJson<T>(path: string, q: Record<string, string>): Promise<T> {
  const res = await authFetch(`${BASE_URL}${path}?${new URLSearchParams(q).toString()}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(await readApiError(res, `Failed to load ${path} (${res.status})`));
  return res.json();
}

// One request per key for the page's lifetime (a failure is retried next time).
const memo = new Map<string, Promise<unknown>>();
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!memo.has(key)) {
    const p = load();
    p.catch(() => memo.delete(key));
    memo.set(key, p);
  }
  return memo.get(key) as Promise<T>;
}

/** The seasons a Year ahead year (`range` = Jan – Dec of it) or the Long-term year (Nov – Oct) holds. */
export function useSeasons(range: { from: string; to: string } | null): Season[] {
  const [state, setState] = useState<{ key: string; list: Season[] } | null>(null);
  const key = range ? `${range.from}:${range.to}` : "";
  useEffect(() => {
    if (!range) return;
    let live = true;
    type Row = { cal_year: number; period_code: string; period_name: string; from_date: string; to_date: string; season_start?: string; season_end?: string };
    once(`seasons:${key}`, () => getJson<{ seasons?: Row[] }>("period/season-by-date", { start_date: range.from, end_date: range.to }))
      .then((j) => { if (live) setState({ key, list: (j.seasons ?? []).map((r) => ({ code: r.period_code, name: r.period_name, year: r.cal_year, from: r.season_start ?? r.from_date, to: r.season_end ?? r.to_date })) }); },
        () => { if (live) setState({ key, list: [] }); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state?.key === key ? state.list : [];
}

/** The season shown by default: the one holding today, else the same season of the list's year, else the first. */
export function defaultSeason(list: Season[]): Season | null {
  const today = todayIso();
  const now = list.find((s) => s.from <= today && today <= s.to);
  if (now) return now;
  // G1 Jan – Feb, G2 Mar, G3 Apr – May, G4 Jun, G5 Jul – Aug, G6 Sep, G7 Oct, G8 Nov, G9 Dec.
  const m = Number(today.slice(5, 7));
  const code = ["G1", "G1", "G2", "G3", "G3", "G4", "G5", "G5", "G6", "G7", "G8", "G9"][m - 1];
  return list.find((s) => s.code === code) ?? list[0] ?? null;
}

type SeasonForecastBlock = { block: number; forecast_demand?: number | null; forecast_value?: number | null; actual_demand?: number | null; actual_value?: number | null; mape?: number | null; roastering?: number | null; udm?: number | null };
type SeasonForecastResponse = {
  data_id: number; ts_period: string; status: string; from_date: string; to_date: string;
  forecasts?: { forecasted_by: string; period_mape?: number | null; mape_error_ranges?: { error_range: string; blocks: number; percent: number }[]; blocks: SeasonForecastBlock[] }[];
};

/** The season's averaged forecast as the page's MeanDemandData (System / Manual lines; a field is null
 *  when any block lacks it). */
export function useSeasonForecast(season: Season | null, refreshN = 0): { data: MeanDemandData | null; loading: boolean; error: string | null } {
  const [state, setState] = useState<{ key: string; data: MeanDemandData | null; error: string | null } | null>(null);
  const key = season ? `${seasonKey(season)}:${refreshN}` : "";
  useEffect(() => {
    if (!season) return;
    let live = true;
    stateParam().then((state) => getJson<SeasonForecastResponse>("mean-demand-forecast/season", { state, period_code: season.code, year: String(season.year), location_id: "10030" })).then(
      (j) => {
        const line = (f: NonNullable<SeasonForecastResponse["forecasts"]>[number] | undefined): MeanForecastLine | null => {
          if (!f?.blocks?.length) return null;
          const by = [...f.blocks].sort((a, b) => a.block - b.block);
          const col = (pick: (b: SeasonForecastBlock) => number | null | undefined) => {
            const a = Array.from({ length: 96 }, (_, i) => { const v = by[i] ? pick(by[i]) : undefined; return v == null ? NaN : Number(v); });
            return a.some((v) => Number.isNaN(v)) ? null : a;
          };
          const forecast = col((b) => b.forecast_demand ?? b.forecast_value);
          if (!forecast) return null;
          return { forecast, actual: col((b) => b.actual_demand ?? b.actual_value), mape: col((b) => b.mape), roastering: col((b) => b.roastering), udm: col((b) => b.udm), periodMape: f.period_mape ?? null, errorRanges: errorRangesOf(f.mape_error_ranges) };
        };
        const find = (name: string) => j.forecasts?.find((f) => f.forecasted_by === name);
        const data: MeanDemandData = { dataId: j.data_id, from: j.from_date, to: j.to_date, period: j.ts_period, status: j.status, system: line(find("System")), manual: line(find("Manual")) };
        if (live) setState({ key, data, error: null });
      },
      (e: Error) => { if (live) setState({ key, data: null, error: e.message }); },
    );
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = state?.key === key;
  return { data: ready ? state!.data : null, loading: !!season && !ready, error: ready ? state!.error : null };
}

/** Every location's average day over the season (weather/seasons), shaped like useWeather. */
export function useSeasonWeather(season: Season | null): Weather {
  const [state, setState] = useState<{ key: string; locations: Record<string, WeatherBlocks>; error: string | null } | null>(null);
  const key = season ? seasonKey(season) : "";
  useEffect(() => {
    if (!season) return;
    let live = true;
    once(`season-weather:${key}`, () => getJson<{ locations?: Record<string, Record<string, Record<string, number | null>>> }>("weather/seasons", { period_code: season.code, year: String(season.year), client_id: WEATHER_CLIENT_ID }))
      .then((j) => {
        // Block-first ("1": { temperature … }) → field-first (temperature: { "1": … }), like weather/multi.
        const locations: Record<string, WeatherBlocks> = {};
        Object.entries(j.locations ?? {}).forEach(([id, byBlock]) => {
          const w: Record<string, Record<string, number>> = {};
          Object.entries(byBlock ?? {}).forEach(([block, fields]) => Object.entries(fields ?? {}).forEach(([f, v]) => { if (v != null) (w[f] ??= {})[block] = v; }));
          locations[id] = w as unknown as WeatherBlocks;
        });
        if (live) setState({ key, locations, error: null });
      }, (e: Error) => { if (live) setState({ key, locations: {}, error: e.message }); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = state?.key === key;
  const days = useMemo(() => {
    const out: Record<string, WeatherDay> = {};
    if (ready) Object.entries(state!.locations).forEach(([id, w]) => { const d = toWeatherDay(w); if (d) out[id] = d; });
    return out;
  }, [ready, state]);
  return { locations: Object.keys(days), days, loading: !!season && !ready, error: ready ? state!.error : null };
}
