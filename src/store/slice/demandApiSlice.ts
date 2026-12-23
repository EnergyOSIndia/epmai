import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import type {
    DemandApiResponse,
    DemandCalendarData,
    DemandQueryParams,
    DemandState,
    DayAheadApiResponse,
    DayAheadData,
    LongTermSeason,
    LongTermSeasonApiResponse,
    MeanDemandData,
    MeanDemandForecastApiResponse,
    MeanForecastLine,
    Season,
    SeasonApiResponse,
    WeatherApiResponse,
    WeatherBlocks,
} from "../features/demandTypes";
import BASE_URL from '../../../BASE_URL'
import { authFetch } from "@/lib/auth";
import { fetchJson } from "@/lib/apiClient";
import { stateParam } from "@/lib/locations";

/** demand-forcast/ and mean-demand-forecast take the state's name (`state`, today "State01", from the
 *  location list) beside location_id. */
const withState = async (q: URLSearchParams) => { q.set("state", await stateParam()); return q.toString(); };
import { cachedJson } from "@/lib/idbCache";
import { addRequestCases } from "@/store/requestCases";

const initialState: DemandState = {
    data: null,
    loading: false,
    error: null,
    weekData: null,
    weekLoading: false,
    weekError: null,
    dayData: null,
    dayDataId: null,
    dayLoading: false,
    dayError: null,
    dayRequestId: null,
    yearData: null,
    yearLoading: false,
    yearError: null,
    seasons: null,
    yearDay: null,
    yearDayRequestId: null,
    yearRequestId: null,
    weather: null,
    weatherLoading: false,
    weatherError: null,
    weatherRequestId: null,
    weekAhead: null,
    weekAheadLoading: false,
    weekAheadError: null,
    weekAheadRequestId: null,
    monthAhead: null,
    monthAheadLoading: false,
    monthAheadError: null,
    monthAheadRequestId: null,
    mean: null,
    meanLoading: false,
    meanError: null,
    meanRequestId: null,
    longTermData: null,
    longTermLoading: false,
    longTermError: null,
    longTermRequestId: null,
    longTermSeasons: null,
};

// Helper to transform API response rows into 96-block calendar format
function transformDemandRows(rows: DemandApiResponse["rows"]): DemandCalendarData {
    const dates: string[] = [];
    const dem: number[][] = [];
    const av: number[][] = [];
    const C: number[][][] = [];
    const P: number[][][] = [];

    rows.forEach((row) => {
        dates.push(row.ts_date);

        const blocks: number[] = [];
        for (let b = 1; b <= 96; b++) {
            blocks.push(Number(row[`block_${b}`]) || 0);
        }

        dem.push(blocks);
        av.push([...blocks]);
        C.push([[...blocks]]);
        P.push([new Array(96).fill(0)]);
    });

    return {
        dates,
        cats: ["Forecast Demand"],
        plants: ["System Forecast"],
        plantType: { "System Forecast": "ISGS" },
        C,
        P,
        dem,
        av,
    };
}

// 1. Month-ahead Thunk
export const fetchDemandForecast = createAsyncThunk<
    DemandCalendarData,
    DemandQueryParams | undefined
>("demand/fetchDemandForecast", async (params) => {
    const query = new URLSearchParams({
        data_id: String(params?.data_id ?? 102130),
        from_date: params?.from_date ?? "2026-11-01",
        to_date: params?.to_date ?? "2026-11-30",
        location_id: String(params?.location_id ?? 10030),
        forcasted_by: params?.forcasted_by ?? "System",
        table: params?.table ?? "daily",
    });

    const json = await fetchJson<DemandApiResponse>(`${BASE_URL}demand-forcast/?${await withState(query)}`, "Failed to fetch forecast");
    return transformDemandRows(json.rows);
});

// 2. Week-ahead Thunk (data_id=102120)
export const fetchWeekDemandForecast = createAsyncThunk<
    DemandCalendarData,
    DemandQueryParams | undefined
>("demand/fetchWeekDemandForecast", async (params) => {
    const query = new URLSearchParams({
        data_id: String(params?.data_id ?? 102120),
        from_date: params?.from_date ?? "2026-10-19",
        to_date: params?.to_date ?? "2026-10-25",
        location_id: String(params?.location_id ?? 10030),
        forcasted_by: params?.forcasted_by ?? "System",
        table: params?.table ?? "daily",
    });

    const json = await fetchJson<DemandApiResponse>(`${BASE_URL}demand-forcast/?${await withState(query)}`, "Failed to fetch week forecast");
    return transformDemandRows(json.rows);
});

// 3. Day-ahead Thunk (data_id=102110 by default — 102120 / 102130 for the Week / Month-ahead
// forecast of a date; from_date = to_date): System Forecast for one date, plus —
// for today or earlier — Actual, Roastering, MAPE and UDM per block and the error bands.
// Also fetches the Manual forecast (if any) from the tuneup API.
export const fetchDayAhead = createAsyncThunk<DayAheadData, { date: string; data_id?: number }>(
    "demand/fetchDayAhead",
    async ({ date, data_id = 102110 }) => {
        const query = new URLSearchParams({
            data_id: String(data_id),
            from_date: date,
            to_date: date,
            location_id: "10030",
            forecasted_by: "System",
        });
        const res = await authFetch(`${BASE_URL}Demand_forcast?${query.toString()}`, {
            headers: { accept: "*/*" },
        });

        // 404 = no forecast saved for that date: an empty day, not a failure.
        if (res.status === 404) return emptyDay(date);
        if (!res.ok) throw new Error(`Failed to fetch day-ahead forecast: ${res.statusText}`);
        const json: DayAheadApiResponse = await res.json();
        const day = dayFromApi(json.days?.find((d) => d.date === date) ?? json.days?.[0], date);

        // Fetch Manual forecast from demand-forcast API (same table, forecasted_by=Manual)
        try {
            const manualQuery = new URLSearchParams({
                data_id: String(data_id),
                from_date: date,
                to_date: date,
                location_id: "10030",
                forcasted_by: "Manual",
            });
            const manualRes = await authFetch(`${BASE_URL}demand-forcast/?${await withState(manualQuery)}`, {
                headers: { accept: "*/*" },
            });
            if (manualRes.ok) {
                const manualJson: DemandApiResponse = await manualRes.json();
                if (manualJson.rows?.length) {
                    const row = manualJson.rows[0];
                    const manualBlocks: number[] = [];
                    for (let b = 1; b <= 96; b++) {
                        manualBlocks.push(Number(row[`block_${b}`]) || 0);
                    }
                    day.manual = manualBlocks;
                    day.manualDayMape = Number(row.day_mape) || null;
                }
            }
        } catch {
            // Manual forecast not available — not an error
        }

        return day;
    },
);

const emptyDay = (date: string): DayAheadData =>
    ({ date, forecast: null, actual: null, mape: null, roastering: null, udm: null, errorRanges: null, dayMape: null, manual: null, manualDayMape: null });

/** One API day → 96-block arrays. Actual / Roastering / MAPE / UDM and the error bands only when
 *  the API has actuals for it (today or earlier). */
function dayFromApi(day: DayAheadApiResponse["days"][number] | undefined, date: string): DayAheadData {
    if (!day?.blocks?.length) return emptyDay(date);
    // One field of every block, in block order; null when any block lacks it.
    const byBlock = [...day.blocks].sort((a, b) => a.block - b.block);
    const col = (pick: (b: DayAheadApiResponse["days"][number]["blocks"][number]) => number | undefined) => {
        const a = Array.from({ length: 96 }, (_, i) => Number(pick(byBlock[i] ?? ({} as never))));
        return a.some((v) => Number.isNaN(v)) ? null : a;
    };
    const past = day.show_actuals;
    return {
        date,
        forecast: col((b) => b.forecast_value),
        actual: past ? col((b) => b.actual_value) : null,
        mape: past ? col((b) => b.mape) : null,
        roastering: past ? col((b) => b.roastering) : null,
        udm: past ? col((b) => b.udm) : null,
        errorRanges: past && day.mape_error_ranges?.length
            ? day.mape_error_ranges.map((r) => ({ range: r.error_range, blocks: r.blocks, percent: r.percent }))
            : null,
        dayMape: day.day_mape ?? null,
        manual: null,
        manualDayMape: null,
    };
}

/** day_ahead for a date range and horizon (data_id): one DayAheadData per date from `from_date` to
 *  `to_date`, in order; dates the API has nothing for (or a 404 for the whole range) come back empty. */
async function loadDayAheadRange(
    dataId: number, from_date: string, to_date: string, sync = false,
): Promise<{ from: string; days: DayAheadData[]; changed: boolean }> {
    const query = new URLSearchParams({
        data_id: String(dataId),
        from_date,
        to_date,
        location_id: "10030",
        forecasted_by: "System",
    });
    // Cache-first (IndexedDB, see lib/idbCache.ts): the saved response is used when there is one;
    // `sync` calls the API and saves it if it differs. A 404 (nothing saved) is cached as null.
    const { value: json, changed } = await cachedJson<DayAheadApiResponse | null>(`day-ahead:${query.toString()}`, async () => {
        const res = await authFetch(`${BASE_URL}Demand_forcast?${query.toString()}`, {
            headers: { accept: "*/*" },
        });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Failed to fetch forecast: ${res.statusText}`);
        return (await res.json()) as DayAheadApiResponse;
    }, sync);
    const dates: string[] = [];
    for (const d = new Date(from_date + "T00:00:00"), end = new Date(to_date + "T00:00:00"); d <= end; d.setDate(d.getDate() + 1)) {
        dates.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
    }
    return { from: from_date, changed, days: dates.map((date) => dayFromApi(json?.days?.find((d) => d.date === date), date)) };
}

type RangeArgs = { from_date: string; to_date: string; sync?: boolean };
type RangeOut = { from: string; days: DayAheadData[]; changed: boolean };

// 3b. Week-ahead Thunk (Demand_forcast API, data_id=102120): the Monday–Sunday week.
export const fetchWeekDayAhead = createAsyncThunk<RangeOut, RangeArgs>(
    "demand/fetchWeekDayAhead",
    ({ from_date, to_date, sync }) => loadDayAheadRange(102120, from_date, to_date, sync),
);

// 3c. Month-ahead Thunk (Demand_forcast API, data_id=102130): one calendar month.
export const fetchMonthDayAhead = createAsyncThunk<RangeOut, RangeArgs>(
    "demand/fetchMonthDayAhead",
    ({ from_date, to_date, sync }) => loadDayAheadRange(102130, from_date, to_date, sync),
);

// 3d. Planning-horizon Thunk (mean-demand-forecast): the saved forecast of one period — a date
// (102110), a Mon–Sun week (102120), a calendar month (102130) or a calendar year (102140) — as one
// 96-block line per forecaster (System / Manual); actual, MAPE, roastering and UDM once it's over.
// A period with nothing saved (404 forecast_not_found) comes back empty, not as an error.
export const fetchMeanDemandForecast = createAsyncThunk<MeanDemandData, { data_id: number; from_date: string; to_date: string }>(
    "demand/fetchMeanDemandForecast",
    async ({ data_id, from_date, to_date }) => {
        // Intra-day (102100): no mean-demand-forecast; the Demand_forcast API has it (System and Manual).
        if (data_id === 102100) return loadIntradayForecast(from_date, to_date);
        // Long term, a month or season: mean-demand-forecast averages only the whole saved period.
        if (data_id === 102150 && !(from_date === "2026-11-01" && to_date === "2031-10-31")) return loadLongTermRange(from_date, to_date);
        const query = new URLSearchParams({ data_id: String(data_id), location_id: "10030", from_date, to_date });
        const res = await authFetch(`${BASE_URL}mean-demand-forecast?${await withState(query)}`, {
            headers: { accept: "*/*" },
        });
        const empty: MeanDemandData = { dataId: data_id, from: from_date, to: to_date, period: "", status: "not_found", system: null, manual: null };
        if (res.status === 404) return empty;
        if (!res.ok) {
            let detail = res.statusText;
            try { const body = await res.json(); detail = body?.detail?.message ?? detail; } catch { /* keep statusText */ }
            throw new Error(`Failed to fetch forecast: ${detail}`);
        }
        const json: MeanDemandForecastApiResponse = await res.json();
        // One forecaster → 96-block arrays; a field becomes null when any block lacks it.
        const line = (f: MeanDemandForecastApiResponse["forecasts"][number] | undefined): MeanForecastLine | null => {
            if (!f?.blocks?.length) return null;
            const byBlock = [...f.blocks].sort((a, b) => a.block - b.block);
            const col = (pick: (b: MeanDemandForecastApiResponse["forecasts"][number]["blocks"][number]) => number | undefined) => {
                const a = Array.from({ length: 96 }, (_, i) => Number(pick(byBlock[i] ?? ({} as never))));
                return a.some((v) => Number.isNaN(v)) ? null : a;
            };
            const forecast = col((b) => b.forecast_value);
            if (!forecast) return null;
            return {
                forecast,
                actual: col((b) => b.actual_value), mape: col((b) => b.mape),
                roastering: col((b) => b.roastering), udm: col((b) => b.udm),
                periodMape: f.period_mape ?? null,
                // The API's mape_error_ranges (% of blocks per band, 7 bands) when sent.
                errorRanges: f.mape_error_ranges?.length === 7 ? f.mape_error_ranges.map((r) => Number(r.percent) || 0) : null,
            };
        };
        const by = (name: string) => json.forecasts?.find((f) => f.forecasted_by === name);
        return { ...empty, period: json.ts_period, status: json.status, system: line(by("System")), manual: line(by("Manual")) };
    },
);

/** Intra-day (data_id 102100) from Demand_forcast?data_id=102100&from_date&to_date&location_id&forecasted_by,
 *  as a MeanDemandData (one line each for System and Manual). Actual / MAPE / Roastering / UDM come
 *  only up to the API's `actuals_till_block` (the current block today), so those arrays can be
 *  shorter than 96. The API answers 200 with status "error" (forecast_not_found) when nothing is saved. */
async function loadIntradayForecast(from_date: string, to_date: string): Promise<MeanDemandData> {
    const empty: MeanDemandData = { dataId: 102100, from: from_date, to: to_date, period: "", status: "not_found", system: null, manual: null };
    type Day = DayAheadApiResponse["days"][number] & { actuals_till_block?: number };
    const get = async (by: "System" | "Manual"): Promise<Day | null> => {
        const query = new URLSearchParams({ data_id: "102100", from_date, to_date, location_id: "10030", forecasted_by: by });
        const res = await authFetch(`${BASE_URL}Demand_forcast?${query.toString()}`, { headers: { accept: "*/*" } });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Failed to fetch intra-day forecast: ${res.statusText}`);
        const json = (await res.json()) as DayAheadApiResponse & { status?: string };
        if (json.status === "error") return null;
        return (json.days?.find((d) => d.date === from_date) ?? json.days?.[0] ?? null) as Day | null;
    };
    const line = (d: Day | null): MeanForecastLine | null => {
        if (!d?.blocks?.length) return null;
        const byBlock = [...d.blocks].sort((a, b) => a.block - b.block);
        const forecast = Array.from({ length: 96 }, (_, i) => Number(byBlock[i]?.forecast_value));
        if (forecast.some((v) => Number.isNaN(v))) return null;
        // Blocks with actuals: the first `actuals_till_block` (or as many as carry an actual).
        const n = d.show_actuals ? Math.min(96, d.actuals_till_block ?? byBlock.filter((b) => b.actual_value != null).length) : 0;
        const col = (pick: (b: Day["blocks"][number]) => number | undefined) => {
            if (!n) return null;
            const a = byBlock.slice(0, n).map((b) => Number(pick(b)));
            return a.some((v) => Number.isNaN(v)) ? null : a;
        };
        return {
            forecast,
            actual: col((b) => b.actual_value), mape: col((b) => b.mape),
            roastering: col((b) => b.roastering), udm: col((b) => b.udm),
            periodMape: d.day_mape ?? null,
        };
    };
    const [sys, man] = await Promise.all([get("System"), get("Manual").catch(() => null)]);
    const system = line(sys), manual = line(man);
    if (!system && !manual) return empty;
    return { ...empty, period: from_date, status: "running", system, manual };
}

/** Long term (102150) over any range (a month, a season), averaged block by block here.
 *  Forecast: demand-forcast's daily rows (Demand_forcast repeats the whole period's average day for
 *  every date at 102150, so it can't tell months apart). Actual / Roastering / UDM: Demand_forcast's
 *  days that show actuals; MAPE is worked out from that actual and this forecast. */
async function loadLongTermRange(from_date: string, to_date: string): Promise<MeanDemandData> {
    const empty: MeanDemandData = { dataId: 102150, from: from_date, to: to_date, period: "", status: "not_found", system: null, manual: null };
    const rowsOf = async (by: "System" | "Manual"): Promise<DemandApiResponse["rows"]> => {
        const query = new URLSearchParams({ data_id: "102150", from_date, to_date, location_id: "10030", forcasted_by: by, table: "daily" });
        const json = await fetchJson<DemandApiResponse>(`${BASE_URL}demand-forcast/?${await withState(query)}`, "Failed to fetch long-term forecast");
        return json.rows ?? [];
    };
    type Day = DayAheadApiResponse["days"][number];
    const actualDays = async (): Promise<Day[]> => {
        const query = new URLSearchParams({ data_id: "102150", from_date, to_date, location_id: "10030", forecasted_by: "System" });
        const res = await authFetch(`${BASE_URL}Demand_forcast?${query.toString()}`, { headers: { accept: "*/*" } });
        if (!res.ok) return [];
        const json = (await res.json()) as DayAheadApiResponse & { status?: string };
        return json.status === "error" ? [] : (json.days ?? []).filter((d) => d.show_actuals && d.blocks?.length);
    };
    const mean = (vals: number[]) => (vals.length ? vals.reduce((a, v) => a + v, 0) / vals.length : NaN);
    const blockAvg = (rows: DemandApiResponse["rows"]) => {
        if (!rows.length) return null;
        const out = Array.from({ length: 96 }, (_, i) => mean(rows.map((r) => Number(r[`block_${i + 1}`])).filter((v) => !Number.isNaN(v))));
        return out.some((v) => Number.isNaN(v)) ? null : out;
    };
    const [sysRows, manRows, act] = await Promise.all([rowsOf("System"), rowsOf("Manual").catch(() => []), actualDays().catch(() => [] as Day[])]);
    const col = (pick: (b: Day["blocks"][number]) => number | null | undefined) => {
        if (!act.length) return null;
        const out = Array.from({ length: 96 }, (_, i) => mean(act.map((d) => d.blocks.find((b) => b.block === i + 1)).map((b) => (b ? pick(b) : null)).filter((v): v is number => v != null).map(Number)));
        return out.some((v) => Number.isNaN(v)) ? null : out;
    };
    const actual = col((b) => b.actual_value), roastering = col((b) => b.roastering), udm = col((b) => b.udm);
    const line = (forecast: number[] | null): MeanForecastLine | null => forecast && {
        forecast, actual, roastering, udm, periodMape: null,
        mape: actual ? actual.map((a, i) => (a ? (Math.abs(a - forecast[i]) / a) * 100 : 0)) : null,
    };
    const system = line(blockAvg(sysRows)), manual = line(blockAvg(manRows));
    if (!system && !manual) return empty;
    return { ...empty, period: "", status: "running", system, manual };
}

// 4. Year-ahead Thunk (data_id=102140). Cache-first: the saved IndexedDB copy is used when there
// is one; `sync: true` calls the API and saves the response if it differs (see lib/idbCache.ts).
export const fetchYearDemandForecast = createAsyncThunk<
    { data: DemandCalendarData; changed: boolean },
    (DemandQueryParams & { sync?: boolean }) | undefined
>("demand/fetchYearDemandForecast", async (params) => {
    const query = new URLSearchParams({
        data_id: String(params?.data_id ?? 102140),
        from_date: params?.from_date ?? "2026-11-01",
        to_date: params?.to_date ?? "2027-10-31",
        location_id: String(params?.location_id ?? 10030),
        forcasted_by: params?.forcasted_by ?? "System",
        table: params?.table ?? "daily",
    });

    const { value: rows, changed } = await cachedJson(`year:${query.toString()}`, async () => {
        const json = await fetchJson<DemandApiResponse>(`${BASE_URL}demand-forcast/?${await withState(query)}`, "Failed to fetch year forecast");
        return json.rows;
    }, params?.sync);
    return { data: transformDemandRows(rows), changed };
});

// 5. Year-ahead single day (data_id=102140, from_date = to_date) — opened from the year grid.
// Cached under "year-day:"; a year-ahead Sync DB clears these so days re-load fresh.
export const fetchYearDayDemand = createAsyncThunk<
    { date: string; dem: number[] },
    DemandQueryParams & { date: string }
>("demand/fetchYearDayDemand", async (params) => {
    const query = new URLSearchParams({
        data_id: String(params.data_id ?? 102140),
        from_date: params.date,
        to_date: params.date,
        location_id: String(params.location_id ?? 10030),
        forcasted_by: params.forcasted_by ?? "System",
        table: params.table ?? "daily",
    });

    const { value: rows } = await cachedJson(`year-day:${query.toString()}`, async () => {
        const json = await fetchJson<DemandApiResponse>(`${BASE_URL}demand-forcast/?${await withState(query)}`, "Failed to fetch day forecast");
        return json.rows;
    });
    const data = transformDemandRows(rows);
    return { date: params.date, dem: data.dem[0] ?? [] };
});

// 6. Seasons covering a date range (cache-first, like the year-ahead forecast)
export const fetchSeasons = createAsyncThunk<
    { seasons: Season[]; changed: boolean },
    { start_date: string; end_date: string; sync?: boolean }
>("demand/fetchSeasons", async ({ start_date, end_date, sync }) => {
    const query = new URLSearchParams({ start_date, end_date });
    const { value: seasons, changed } = await cachedJson(`season-by-date:${query.toString()}`, async () => {
        const json = await fetchJson<SeasonApiResponse>(`${BASE_URL}period/season-by-date?${query.toString()}`, "Failed to fetch seasons");
        return json.seasons;
    }, sync);
    return { seasons, changed };
});

// 7. Weather for every location on one date
export const fetchWeather = createAsyncThunk<
    { date: string; locations: Record<string, WeatherBlocks> },
    { date: string; client_id: string; location_id?: string }
>("demand/fetchWeather", async ({ date, client_id, location_id }) => {
    const query = new URLSearchParams({ date, client_id });
    if (location_id) query.set("location_id", location_id);
    const json = await fetchJson<WeatherApiResponse>(`${BASE_URL}weather/multi?${query.toString()}`, "Failed to fetch weather");
    const locations: Record<string, WeatherBlocks> = {};
    Object.entries(json.locations ?? {}).forEach(([id, l]) => { if (l?.current) locations[id] = l.current; });
    return { date, locations };
});

// 7b. Planning horizon Week / Month ahead weather: weather/multi/average — every location's average
// day over the period, 96 blocks. The API keys it block-first ("1": { temperature … }); it is turned
// field-first (temperature: { "1": … }), the shape weather/multi uses, so the weather card is the same.
export const fetchWeatherAverage = createAsyncThunk<
    { from: string; to: string; locations: Record<string, WeatherBlocks> },
    { from_date: string; to_date: string; client_id: string }
>("demand/fetchWeatherAverage", async ({ from_date, to_date, client_id }) => {
    const query = new URLSearchParams({ from_date, to_date, client_id });
    const json = await fetchJson<{ locations?: Record<string, Record<string, Record<string, number | null>>> }>(`${BASE_URL}weather/multi/average?${query.toString()}`, "Failed to fetch average weather");
    const locations: Record<string, WeatherBlocks> = {};
    Object.entries(json.locations ?? {}).forEach(([id, byBlock]) => {
        const w: Record<string, Record<string, number>> = {};
        Object.entries(byBlock ?? {}).forEach(([block, fields]) => {
            Object.entries(fields ?? {}).forEach(([f, v]) => { if (v != null) (w[f] ??= {})[block] = v; });
        });
        locations[id] = w as unknown as WeatherBlocks;
    });
    return { from: from_date, to: to_date, locations };
});

// 8. Long-term Thunk (data_id=102150). The API caps a request at 1830 days, so the range is
// fetched one calendar year at a time and merged in date order. Cache-first like the year ahead.
export const fetchLongTermDemandForecast = createAsyncThunk<
    { data: DemandCalendarData; changed: boolean },
    (DemandQueryParams & { sync?: boolean; discom?: "central" | "east" | "west"; division?: number | null }) | undefined
>("demand/fetchLongTermDemandForecast", async (params) => {
    const from = params?.from_date ?? "2026-11-01";
    let to = params?.to_date ?? "2031-12-31";
    const discom = params?.discom;
    if (discom) {
        // A discom (zone-demand/data) or one of its divisions (division-demand/data): one row of 96
        // blocks per day, like demand-forcast's daily table. Their reach is today + 5 years.
        const max = new Date(); max.setFullYear(max.getFullYear() + 5);
        const maxIso = `${max.getFullYear()}-${String(max.getMonth() + 1).padStart(2, "0")}-${String(max.getDate()).padStart(2, "0")}`;
        if (to > maxIso) to = maxIso;
        const division = params?.division ?? null;
        const path = division ? "division-demand/data" : "zone-demand/data";
        const chunks: { from_date: string; to_date: string }[] = [];
        for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
            chunks.push({ from_date: y === Number(from.slice(0, 4)) ? from : `${y}-01-01`, to_date: y === Number(to.slice(0, 4)) ? to : `${y}-12-31` });
        }
        const base: Record<string, string> = division
            ? { state: await stateParam(), discom, location_id: String(division), data_id: String(params?.data_id ?? 102150), forecasted_by: params?.forcasted_by ?? "System" }
            : { discom, data_id: String(params?.data_id ?? 102150), forecasted_by: params?.forcasted_by ?? "System" };
        const key = `longterm:${path}:${new URLSearchParams({ ...base, from_date: from, to_date: to }).toString()}`;
        type DayBlocks = { date: string; blocks?: { block: number; Forecasted_demand?: number | null }[] };
        const { value: rows, changed } = await cachedJson(key, async () => {
            const parts = await Promise.all(chunks.map(async ({ from_date, to_date }) => {
                const query = new URLSearchParams({ ...base, from_date, to_date });
                const json = await fetchJson<{ data?: DayBlocks[] }>(`${BASE_URL}${path}?${query.toString()}`, "Failed to fetch long-term forecast");
                return (json.data ?? []).filter((d) => d.blocks?.length).map((d) => {
                    const row = { ts_date: d.date } as DemandApiResponse["rows"][number];
                    for (const b of d.blocks!) if (b.block >= 1 && b.block <= 96) row[`block_${b.block}`] = Number(b.Forecasted_demand) || 0;
                    return row;
                });
            }));
            return parts.flat().sort((a, b) => a.ts_date.localeCompare(b.ts_date));
        }, params?.sync);
        return { data: transformDemandRows(rows), changed };
    }
    const base = {
        data_id: String(params?.data_id ?? 102150),
        location_id: String(params?.location_id ?? 10030),
        forcasted_by: params?.forcasted_by ?? "System",
        table: params?.table ?? "daily",
    };
    const chunks: { from_date: string; to_date: string }[] = [];
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
        chunks.push({
            from_date: y === Number(from.slice(0, 4)) ? from : `${y}-01-01`,
            to_date: y === Number(to.slice(0, 4)) ? to : `${y}-12-31`,
        });
    }

    const key = `longterm:${new URLSearchParams({ ...base, from_date: from, to_date: to }).toString()}`;
    const { value: rows, changed } = await cachedJson(key, async () => {
        const parts = await Promise.all(chunks.map(async ({ from_date, to_date }) => {
            const query = new URLSearchParams({ ...base, from_date, to_date });
            const json = await fetchJson<DemandApiResponse>(`${BASE_URL}demand-forcast/?${await withState(query)}`, "Failed to fetch long-term forecast");
            return json.rows ?? [];
        }));
        return parts.flat().sort((a, b) => a.ts_date.localeCompare(b.ts_date));
    }, params?.sync);
    return { data: transformDemandRows(rows), changed };
});

// 9. Seasons of each calendar year (period/seasons?year=), merged. Cache-first.
export const fetchLongTermSeasons = createAsyncThunk<
    { seasons: LongTermSeason[]; changed: boolean },
    { years: number[]; sync?: boolean }
>(
    "demand/fetchLongTermSeasons",
    async ({ years, sync }) => {
        const { value: seasons, changed } = await cachedJson(`longterm-seasons:${years.join(",")}`, async () => {
            const all = await Promise.all(years.map(async (year) => {
                const json = await fetchJson<LongTermSeasonApiResponse>(`${BASE_URL}period/seasons?${new URLSearchParams({ year: String(year) }).toString()}`, `Failed to fetch seasons for ${year}`);
                return json.seasons ?? [];
            }));
            return all.flat();
        }, sync);
        return { seasons, changed };
    }
);

export const demandSlice = createSlice({
    name: "demand",
    initialState,
    reducers: {
        resetDemandState: (state) => {
            state.data = null;
            state.error = null;
            state.loading = false;
            state.weekData = null;
            state.weekLoading = false;
            state.weekError = null;
            state.dayData = null;
            state.dayLoading = false;
            state.dayError = null;
            state.yearData = null;
            state.yearLoading = false;
            state.yearError = null;
            state.seasons = null;
            state.yearDay = null;
        },
    },
    extraReducers: (builder) => {
        addRequestCases(builder, fetchDemandForecast, {
            loading: (s, v) => { s.loading = v; },
            error: (s, v) => { s.error = v; },
            fulfilled: (s, p) => { s.data = p; },
            fallback: "Failed to load month forecast",
        });

        addRequestCases(builder, fetchWeekDemandForecast, {
            loading: (s, v) => { s.weekLoading = v; },
            error: (s, v) => { s.weekError = v; },
            fulfilled: (s, p) => { s.weekData = p; },
            fallback: "Failed to load week forecast",
        });

        // Only the latest request may land — paging quickly fires several.
        addRequestCases(builder, fetchDayAhead, {
            requestId: { get: (s) => s.dayRequestId, set: (s, id) => { s.dayRequestId = id; } },
            loading: (s, v) => { s.dayLoading = v; },
            error: (s, v) => { s.dayError = v; },
            fulfilled: (s, p, a) => { s.dayData = p; s.dayDataId = a.data_id ?? 102110; },
            onReject: (s) => { s.dayData = null; },
            fallback: "Failed to load day forecast",
        });

        // A Sync DB keeps the current cards on screen while it checks the API.
        addRequestCases(builder, fetchWeekDayAhead, {
            requestId: { get: (s) => s.weekAheadRequestId, set: (s, id) => { s.weekAheadRequestId = id; } },
            loading: (s, v) => { s.weekAheadLoading = v; },
            error: (s, v) => { s.weekAheadError = v; },
            fulfilled: (s, p) => { s.weekAhead = { from: p.from, days: p.days }; },
            skipLoading: (a) => !!a.sync,
            fallback: "Failed to load week forecast",
        });

        addRequestCases(builder, fetchMonthDayAhead, {
            requestId: { get: (s) => s.monthAheadRequestId, set: (s, id) => { s.monthAheadRequestId = id; } },
            loading: (s, v) => { s.monthAheadLoading = v; },
            error: (s, v) => { s.monthAheadError = v; },
            fulfilled: (s, p) => { s.monthAhead = { from: p.from, days: p.days }; },
            skipLoading: (a) => !!a.sync,
            fallback: "Failed to load month forecast",
        });

        // Only the latest request may land.
        addRequestCases(builder, fetchMeanDemandForecast, {
            requestId: { get: (s) => s.meanRequestId, set: (s, id) => { s.meanRequestId = id; } },
            loading: (s, v) => { s.meanLoading = v; },
            error: (s, v) => { s.meanError = v; },
            fulfilled: (s, p) => { s.mean = p; },
            onReject: (s) => { s.mean = null; },
            fallback: "Failed to load forecast",
        });

        // A Sync DB keeps the current calendar on screen while it checks the API.
        addRequestCases(builder, fetchYearDemandForecast, {
            requestId: { get: (s) => s.yearRequestId, set: (s, id) => { s.yearRequestId = id; } },
            loading: (s, v) => { s.yearLoading = v; },
            error: (s, v) => { s.yearError = v; },
            fulfilled: (s, p) => { s.yearData = p.data; },
            skipLoading: (a) => !!a?.sync,
            fallback: "Failed to load year forecast",
        });

        // Year Ahead single-day Handlers (only the latest request may land)
        builder
            .addCase(fetchYearDayDemand.pending, (state, action) => {
                state.yearDayRequestId = action.meta.requestId;
            })
            .addCase(fetchYearDayDemand.fulfilled, (state, action) => {
                if (action.meta.requestId !== state.yearDayRequestId) return;
                state.yearDay = action.payload;
            });

        // Only the latest request may land.
        addRequestCases(builder, fetchWeather, {
            requestId: { get: (s) => s.weatherRequestId, set: (s, id) => { s.weatherRequestId = id; } },
            loading: (s, v) => { s.weatherLoading = v; },
            error: (s, v) => { s.weatherError = v; },
            fulfilled: (s, p) => { s.weather = p; },
            onReject: (s) => { s.weather = null; },
            fallback: "Failed to load weather",
        });

        addRequestCases(builder, fetchLongTermDemandForecast, {
            requestId: { get: (s) => s.longTermRequestId, set: (s, id) => { s.longTermRequestId = id; } },
            loading: (s, v) => { s.longTermLoading = v; },
            error: (s, v) => { s.longTermError = v; },
            fulfilled: (s, p) => { s.longTermData = p.data; },
            skipLoading: (a) => !!a?.sync,
            fallback: "Failed to load long-term forecast",
        });
        builder.addCase(fetchLongTermSeasons.fulfilled, (state, action) => {
            state.longTermSeasons = action.payload.seasons;
        });

        // Season Handlers
        builder
            .addCase(fetchSeasons.pending, (state, action) => {
                if (!action.meta.arg.sync) state.seasons = null;
            })
            .addCase(fetchSeasons.fulfilled, (state, action) => {
                state.seasons = action.payload.seasons;
            });
    },
});

export const { resetDemandState } = demandSlice.actions;
export default demandSlice.reducer;
