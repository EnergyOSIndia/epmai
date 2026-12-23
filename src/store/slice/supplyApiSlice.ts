import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import type { AvgSupply, AvgSupplyApiResponse, PlantSupplyApiResponse, SupplyDay, SupplyDayDetail, SupplyGraph, SupplyState } from "../features/supplyTypes";
import BASE_URL from '../../../BASE_URL'
import { authFetch } from "@/lib/auth";
import { fetchJson } from "@/lib/apiClient";
import { cachedJson } from "@/lib/idbCache";
import { addRequestCases } from "@/store/requestCases";

const initialState: SupplyState = {
    week: null,
    weekLoading: false,
    weekError: null,
    weekRequestId: null,
    month: null,
    monthLoading: false,
    monthError: null,
    monthRequestId: null,
    day: null,
    dayDate: null,
    dayLoading: false,
    dayError: null,
    dayRequestId: null,
    period: null,
    periodLoading: false,
    periodError: null,
    periodRequestId: null,
    avg: null,
    avgLoading: false,
    avgError: null,
    avgRequestId: null,
};

const BLOCKS = 96;

/** API days → per-series 96-block arrays (in API order) + demand. A day whose SG and demand are
 *  all zero has no data yet and becomes `null`. */
function transformDays(json: PlantSupplyApiResponse, graph: SupplyGraph): (SupplyDay | null)[] {
    return json.data.map((day) => {
        const series = new Map<string, number[]>();
        const demand = new Array(BLOCKS).fill(0);
        const add = (name: string, b: number, v: number) => {
            if (!series.has(name)) series.set(name, new Array(BLOCKS).fill(0));
            series.get(name)![b] = Math.round((Number(v) || 0) * 100) / 100;
        };
        if (graph === "category") {
            (day.category_graph ?? []).forEach((blk) => {
                const b = blk.block - 1;
                if (b < 0 || b >= BLOCKS) return;
                demand[b] = Number(blk.demand) || 0;
                [...blk.central, ...blk.state].forEach((c) => add(c.category, b, c.sg));
            });
        } else {
            (day.technology_graph ?? []).forEach((blk) => {
                const b = blk.block - 1;
                if (b < 0 || b >= BLOCKS) return;
                demand[b] = Number(blk.demand) || 0;
                blk.data_list.forEach((t) => add(t.technology, b, t.sg));
            });
        }
        const list = [...series.entries()].map(([name, data]) => ({ name, data }));
        const empty = demand.every((v) => !v) && list.every((s) => s.data.every((v) => !v));
        return empty ? null : { date: day.date, series: list, demand };
    });
}

type RangeArgs = { from_date: string; to_date: string; graph: SupplyGraph; sync?: boolean };
type RangeResult = { graph: SupplyGraph; from: string; to: string; days: (SupplyDay | null)[]; changed: boolean };

/** plant-supply/by-category for a date range. Cache-first: the saved IndexedDB copy is used when
 *  there is one; `sync: true` calls the API and saves the response if it differs. */
async function loadRange({ from_date, to_date, graph, sync }: RangeArgs): Promise<RangeResult> {
    const query = new URLSearchParams({ from_date, to_date, graph });
    const { value: json, changed } = await cachedJson(`plant-supply:${query.toString()}`, async () => {
        return await fetchJson<PlantSupplyApiResponse>(`${BASE_URL}plant-supply/by-category?${query.toString()}`, "Failed to fetch plant supply");
    }, sync);
    return { graph, from: from_date, to: to_date, days: transformDays(json, graph), changed };
}

// Week-ahead Supply Availability (one Monday–Sunday week).
export const fetchWeekPlantSupply = createAsyncThunk<RangeResult, RangeArgs>("supply/fetchWeekPlantSupply", loadRange);

// Month-ahead Supply Availability (one calendar month).
export const fetchMonthPlantSupply = createAsyncThunk<RangeResult, RangeArgs>("supply/fetchMonthPlantSupply", loadRange);

/** One API day → both graphs as 96-block arrays, keeping central / state; `null` when the day has
 *  no supply and no demand yet. */
function transformDetail(json: PlantSupplyApiResponse): SupplyDayDetail | null {
    return detailOfDay(json.data[0]);
}

/** One API day → both graphs with the central / state split; null when it has no data. */
function detailOfDay(day: PlantSupplyApiResponse["data"][number] | undefined): SupplyDayDetail | null {
    if (!day) return null;
    const r2 = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
    const demand = new Array(BLOCKS).fill(0);
    const cat = new Map<string, { name: string; group: "Central" | "State"; data: number[] }>();
    (day.category_graph ?? []).forEach((blk) => {
        const b = blk.block - 1;
        if (b < 0 || b >= BLOCKS) return;
        demand[b] = r2(blk.demand);
        const put = (group: "Central" | "State", name: string, v: number) => {
            const key = group + "|" + name;
            if (!cat.has(key)) cat.set(key, { name, group, data: new Array(BLOCKS).fill(0) });
            cat.get(key)!.data[b] = r2(v);
        };
        blk.central.forEach((c) => put("Central", c.category, c.sg));
        blk.state.forEach((c) => put("State", c.category, c.sg));
    });
    const tech = new Map<string, { name: string; central: number[]; state: number[]; data: number[] }>();
    (day.technology_graph ?? []).forEach((blk) => {
        const b = blk.block - 1;
        if (b < 0 || b >= BLOCKS) return;
        if (!demand[b]) demand[b] = r2(blk.demand);
        blk.data_list.forEach((t) => {
            if (!tech.has(t.technology)) tech.set(t.technology, { name: t.technology, central: new Array(BLOCKS).fill(0), state: new Array(BLOCKS).fill(0), data: new Array(BLOCKS).fill(0) });
            const row = tech.get(t.technology)!;
            row.central[b] = r2(t.central_sg); row.state[b] = r2(t.state_sg); row.data[b] = r2(t.sg);
        });
    });
    const category = [...cat.values()], technology = [...tech.values()];
    const empty = demand.every((v) => !v) && category.every((s) => s.data.every((v) => !v));
    return empty ? null : { date: day.date, demand, category, technology };
}

// Day-ahead Supply Availability: one date, both graphs (no `graph` = both). Not cached — always
// straight from the API.
export const fetchDayPlantSupply = createAsyncThunk<{ date: string; detail: SupplyDayDetail | null }, { date: string }>(
    "supply/fetchDayPlantSupply",
    async ({ date }) => {
        const query = new URLSearchParams({ from_date: date, to_date: date });
        const json = await fetchJson<PlantSupplyApiResponse>(`${BASE_URL}plant-supply/by-category?${query.toString()}`, "Failed to fetch plant supply");
        return { date, detail: transformDetail(json) };
    }
);

/** Block-by-block average of several days' detail: each series (and demand) is averaged over the
 *  days that have data; a series missing on a day counts as 0 that day. */
function averageDetails(days: SupplyDayDetail[], label: string): SupplyDayDetail | null {
    if (!days.length) return null;
    const n = days.length;
    const avg = (rows: number[][]) => Array.from({ length: BLOCKS }, (_, b) => Math.round((rows.reduce((s, r) => s + (r[b] ?? 0), 0) / n) * 100) / 100);
    const cat = new Map<string, { name: string; group: "Central" | "State"; rows: number[][] }>();
    const tech = new Map<string, { name: string; central: number[][]; state: number[][]; data: number[][] }>();
    for (const d of days) {
        for (const r of d.category) {
            const key = r.group + "|" + r.name;
            if (!cat.has(key)) cat.set(key, { name: r.name, group: r.group, rows: [] });
            cat.get(key)!.rows.push(r.data);
        }
        for (const r of d.technology) {
            if (!tech.has(r.name)) tech.set(r.name, { name: r.name, central: [], state: [], data: [] });
            const t = tech.get(r.name)!;
            t.central.push(r.central); t.state.push(r.state); t.data.push(r.data);
        }
    }
    return {
        date: label,
        demand: avg(days.map((d) => d.demand)),
        category: [...cat.values()].map((r) => ({ name: r.name, group: r.group, data: avg(r.rows) })),
        technology: [...tech.values()].map((r) => ({ name: r.name, central: avg(r.central), state: avg(r.state), data: avg(r.data) })),
    };
}

// Planning horizon Week / Month / Year ahead: plant-supply/by-category for the whole period (both
// graphs), averaged block by block into one "average day". Only the small average is cached in
// IndexedDB (a year of raw data is ~27 MB); `sync: true` re-calls the API.
export const fetchPeriodPlantSupply = createAsyncThunk<
    { from: string; to: string; days: number; detail: SupplyDayDetail | null; changed: boolean },
    { from_date: string; to_date: string; sync?: boolean }
>("supply/fetchPeriodPlantSupply", async ({ from_date, to_date, sync }) => {
    const { value, changed } = await cachedJson(`plant-supply-avg:${from_date}:${to_date}`, async () => {
        const query = new URLSearchParams({ from_date, to_date });
        const json = await fetchJson<PlantSupplyApiResponse>(`${BASE_URL}plant-supply/by-category?${query.toString()}`, "Failed to fetch plant supply");
        const days = (json.data ?? []).map(detailOfDay).filter((d): d is SupplyDayDetail => !!d);
        return { days: days.length, detail: averageDetails(days, `${from_date}:${to_date}`) };
    }, sync);
    return { from: from_date, to: to_date, ...value, changed };
});

// Planning horizon Day / Week / Month ahead: plant-supply/avg-supply for the period, one graph type
// (category or technology) — each group's 96 block averages and overall average, straight from the
// API (not cached). No location filter: the API's per-location averages are empty.
export const fetchAvgSupply = createAsyncThunk<AvgSupply, { from_date: string; to_date: string; group_by: SupplyGraph }>(
    "supply/fetchAvgSupply",
    async ({ from_date, to_date, group_by }) => {
        const query = new URLSearchParams({ from_date, to_date, group_by, include_blocks: "true" });
        const json = await fetchJson<AvgSupplyApiResponse>(`${BASE_URL}plant-supply/avg-supply?${query.toString()}`, "Failed to fetch average supply");
        const rows = group_by === "category"
            ? (json.category_avg ?? []).map((r) => ({ name: r.category, avg: r.avg_sg, blocks: r.blocks }))
            : (json.technology_avg ?? []).map((r) => ({ name: r.technology, avg: r.avg_sg, blocks: r.blocks }));
        const r2 = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
        return {
            from: from_date, to: to_date, groupBy: group_by, days: json.days ?? 0,
            series: rows.map((r) => ({ name: r.name, avg: r2(r.avg), data: Array.from({ length: BLOCKS }, (_, b) => r2(r.blocks?.[b])) })),
        };
    },
);

// plant-supply/avg-supply?data_id&from_date&to_date&group_by&include_blocks — one row per category /
// technology with its 96 blocks, each block split central_sg / state_sg (null where that side has
// none), plus the period's demand per block (forecast_demand, and actual_demand once it has happened).
type AvgSupplyBlock = { block: number; central_sg: number | null; state_sg: number | null; sg: number | null; actual_demand?: number | null; forecast_demand?: number | null; };
type AvgSupplyRow = { category?: string; technology?: string; variable_cost?: string; avg_sg: number | null; central_avg_sg?: number | null; state_avg_sg?: number | null; blocks?: AvgSupplyBlock[] };
// new-avg-supply also sends plant_data: every plant's SG summed over the period's blocks, with its
// variable cost (vc_price, ₹/kWh) and central / state (in `category`).
type PlantData = { demand_total?: number; total_central_sg?: number; total_state_sg?: number; plant_wise?: { plant_name: string; sg: number | null; vc_price: number | null; category: string }[] };
type AvgSupplyResponse = { days: number; data?: AvgSupplyRow[]; plant_data?: PlantData };

/** Lower bound of a variable-cost band ("0-2" → 0, "above 10" → 10), to order bands cheapest first. */
const bandLow = (band: string) => { const m = band.match(/[\d.]+/); return m ? Number(m[0]) : Number.MAX_SAFE_INTEGER; };

/** data_id of each Planning horizon for avg-supply. */
export const AVG_SUPPLY_ID = { intraday: 102100, day: 102110, week: 102120, month: 102130, year: 102140 } as const;

/** avg-supply (category + technology) → one SupplyDayDetail labelled `label`; null when all zero.
 *  `withVc` (Intra-day / Day-ahead): also new-avg-supply?group_by=variable_cost — the variable-cost
 *  bands per block and every plant's SG with its variable cost. */
async function loadAvgSupply(data_id: number, from_date: string, to_date: string, label: string, withVc = false, season?: { code: string; year: number }): Promise<{ days: number; detail: SupplyDayDetail | null }> {
    // A season (Year ahead · Season wise): plant-supply/season-supply?period_code&year for all three
    // groupings (same rows and plant_data as avg-supply / new-avg-supply).
    const load = async (group_by: "category" | "technology" | "variable_cost", path = "avg-supply") => {
        const query = season
            ? new URLSearchParams({ period_code: season.code, year: String(season.year), group_by, include_blocks: "true" })
            : new URLSearchParams({ data_id: String(data_id), from_date, to_date, group_by, include_blocks: "true" });
        const res = await authFetch(`${BASE_URL}plant-supply/${season ? "season-supply" : path}?${query.toString()}`, { headers: { accept: "*/*" } });
        if (!res.ok) {
            let detail = res.statusText;
            try { const b = await res.json(); detail = b?.detail?.message ?? detail; } catch { /* keep statusText */ }
            throw new Error(`Failed to fetch average supply: ${detail}`);
        }
        return (await res.json()) as AvgSupplyResponse;
    };
    const [cat, tech, vcRes] = await Promise.all([
        load("category"), load("technology"),
        // The variable-cost graph is extra: if it fails, the page still shows Category and Technology.
        withVc ? load("variable_cost", "new-avg-supply").catch(() => null) : Promise.resolve(null),
    ]);
    const r2 = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;
    // One field of a row's blocks, in block order (96 values, missing = 0).
    const col = (row: AvgSupplyRow, pick: (b: AvgSupplyBlock) => number | null | undefined) => {
        const out = new Array<number>(BLOCKS).fill(0);
        for (const b of row.blocks ?? []) if (b.block >= 1 && b.block <= BLOCKS) out[b.block - 1] = r2(pick(b));
        return out;
    };
    const hasSide = (row: AvgSupplyRow, side: "central_sg" | "state_sg") => (row.blocks ?? []).some((b) => b[side] != null);
    const catRows = cat.data ?? [], techRows = tech.data ?? [];
    // Category: central rows first, then state (a category with both sides gives one row each).
    const category = [
        ...catRows.filter((x) => hasSide(x, "central_sg")).map((x) => ({ name: x.category ?? "", group: "Central" as const, data: col(x, (b) => b.central_sg) })),
        ...catRows.filter((x) => hasSide(x, "state_sg")).map((x) => ({ name: x.category ?? "", group: "State" as const, data: col(x, (b) => b.state_sg) })),
    ];
    // Technology: one row per technology with its central and state parts, data = their sum.
    const technology = techRows.map((x) => {
        const central = col(x, (b) => b.central_sg), state = col(x, (b) => b.state_sg);
        return { name: x.technology ?? "", central, state, data: central.map((v, i) => r2(v + state[i])) };
    });
    // Demand: a single day shows the actual where the API has it, else the forecast; a week / month
    // (its average day) the forecast average, else the actual average.
    const first = catRows[0] ?? techRows[0];
    const oneDay = from_date === to_date;
    const demand = first
        ? col(first, (b) => (oneDay ? b.actual_demand ?? b.forecast_demand : b.forecast_demand ?? b.actual_demand))
        : new Array<number>(BLOCKS).fill(0);
    const empty = category.every((x) => x.data.every((v) => !v)) && technology.every((x) => x.data.every((v) => !v));
    const detail: SupplyDayDetail | null = empty ? null : { date: label, demand, category, technology };
    if (detail && vcRes) {
        const vcRows = [...(vcRes.data ?? [])].sort((a, b) => bandLow(a.variable_cost ?? "") - bandLow(b.variable_cost ?? ""));
        detail.vc = vcRows.map((x) => {
            const central = col(x, (b) => b.central_sg), state = col(x, (b) => b.state_sg);
            return { band: x.variable_cost ?? "", central, state, data: central.map((v, i) => r2(v + state[i])) };
        });
        // Plant SG comes summed over the period's blocks: ÷ (96 × days) gives the average MW.
        const perBlock = BLOCKS * Math.max(1, vcRes.days ?? 1);
        detail.plants = (vcRes.plant_data?.plant_wise ?? []).map((p) => ({
            name: p.plant_name, cs: p.category === "central" ? "central" as const : "state" as const,
            vc: Math.round((Number(p.vc_price) || 0) * 100) / 100, sg: r2((Number(p.sg) || 0) / perBlock),
        }));
    }
    return { days: cat.days ?? 0, detail };
}

// Planning horizon Day ahead / Intra-day: plant-supply/avg-supply (data_id 102110 / 102100) for one
// date, as that date's detail (same shape as by-category, with the actual / forecast demand line).
// `withVc`: also the variable-cost bands and the plant-wise SG (the Intra-day / Day-ahead supply page).
export const fetchDayAvgSupply = createAsyncThunk<{ date: string; detail: SupplyDayDetail | null }, { date: string; data_id?: number; withVc?: boolean }>(
    "supply/fetchDayAvgSupply",
    async ({ date, data_id = AVG_SUPPLY_ID.day, withVc = false }) => ({ date, detail: (await loadAvgSupply(data_id, date, date, date, withVc)).detail }),
);

// Planning horizon Week / Month ahead: plant-supply/avg-supply (data_id 102120 / 102130) — the API's
// own 96-block average SG per category and per technology over the range, split central / state;
// `withVc` adds the variable-cost bands and plant-wise SG (new-avg-supply). Cached in IndexedDB (its
// own key with `withVc`, so older saved copies without them are fetched again); `sync: true` re-calls the API.
export const fetchPeriodAvgSupply = createAsyncThunk<
    { from: string; to: string; days: number; detail: SupplyDayDetail | null; changed: boolean },
    { data_id: number; from_date: string; to_date: string; sync?: boolean; withVc?: boolean; season?: { code: string; year: number } }
>("supply/fetchPeriodAvgSupply", async ({ data_id, from_date, to_date, sync, withVc = false, season }) => {
    const { value, changed } = await cachedJson(`avg-supply-v3:${withVc ? "vc:" : ""}${season ? `season:${season.code}-${season.year}` : data_id}:${from_date}:${to_date}`,
        () => loadAvgSupply(data_id, from_date, to_date, `${from_date}:${to_date}`, withVc, season), sync);
    return { from: from_date, to: to_date, ...value, changed };
});

export const supplySlice = createSlice({
    name: "supply",
    initialState,
    reducers: {},
    extraReducers: (builder) => {
        // A Sync DB keeps the current charts on screen while it checks the API.
        addRequestCases(builder, fetchWeekPlantSupply, {
            requestId: { get: (s) => s.weekRequestId, set: (s, id) => { s.weekRequestId = id; } },
            loading: (s, v) => { s.weekLoading = v; },
            error: (s, v) => { s.weekError = v; },
            fulfilled: (s, p) => { s.week = { graph: p.graph, from: p.from, to: p.to, days: p.days }; },
            skipLoading: (a) => !!a.sync,
            fallback: "Failed to load plant supply",
        });
        addRequestCases(builder, fetchMonthPlantSupply, {
            requestId: { get: (s) => s.monthRequestId, set: (s, id) => { s.monthRequestId = id; } },
            loading: (s, v) => { s.monthLoading = v; },
            error: (s, v) => { s.monthError = v; },
            fulfilled: (s, p) => { s.month = { graph: p.graph, from: p.from, to: p.to, days: p.days }; },
            skipLoading: (a) => !!a.sync,
            fallback: "Failed to load plant supply",
        });
        addRequestCases(builder, fetchAvgSupply, {
            requestId: { get: (s) => s.avgRequestId, set: (s, id) => { s.avgRequestId = id; } },
            loading: (s, v) => { s.avgLoading = v; },
            error: (s, v) => { s.avgError = v; },
            fulfilled: (s, p) => { s.avg = p; },
            onReject: (s) => { s.avg = null; },
            fallback: "Failed to load average supply",
        });
        addRequestCases(builder, fetchPeriodAvgSupply, {
            requestId: { get: (s) => s.periodRequestId, set: (s, id) => { s.periodRequestId = id; } },
            loading: (s, v) => { s.periodLoading = v; },
            error: (s, v) => { s.periodError = v; },
            fulfilled: (s, p) => { s.period = { from: p.from, to: p.to, days: p.days, detail: p.detail }; },
            skipLoading: (a) => !!a.sync,
            reportReject: (a) => !a.sync,
            fallback: "Failed to load average supply",
        });
        // A Sync keeps the current charts on screen while it checks the API.
        addRequestCases(builder, fetchPeriodPlantSupply, {
            requestId: { get: (s) => s.periodRequestId, set: (s, id) => { s.periodRequestId = id; } },
            loading: (s, v) => { s.periodLoading = v; },
            error: (s, v) => { s.periodError = v; },
            fulfilled: (s, p) => { s.period = { from: p.from, to: p.to, days: p.days, detail: p.detail }; },
            skipLoading: (a) => !!a.sync,
            reportReject: (a) => !a.sync,
            fallback: "Failed to load plant supply",
        });
        addRequestCases(builder, fetchDayPlantSupply, {
            requestId: { get: (s) => s.dayRequestId, set: (s, id) => { s.dayRequestId = id; } },
            loading: (s, v) => { s.dayLoading = v; },
            error: (s, v) => { s.dayError = v; },
            fulfilled: (s, p) => { s.day = p.detail; s.dayDate = p.date; },
            fallback: "Failed to load plant supply",
        });
        // Planning horizon Day ahead (avg-supply, 102110) fills the same day state.
        addRequestCases(builder, fetchDayAvgSupply, {
            requestId: { get: (s) => s.dayRequestId, set: (s, id) => { s.dayRequestId = id; } },
            loading: (s, v) => { s.dayLoading = v; },
            error: (s, v) => { s.dayError = v; },
            fulfilled: (s, p) => { s.day = p.detail; s.dayDate = p.date; },
            fallback: "Failed to load plant supply",
        });
    },
});

export default supplySlice.reducer;
