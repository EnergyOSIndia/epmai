import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { istNow } from "@/data/engine";
import { SyncDbButton } from "@/components/SyncDbButton";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { AVG_SUPPLY_ID, fetchDayPlantSupply, fetchPeriodAvgSupply, fetchPeriodPlantSupply } from "@/store/slice/supplyApiSlice";
import { BlockSelect, DayNavigator } from "./DayControls";
import { DaySupplyChartCard } from "./DaySupplyChartCard";
import { GraphTypeDropdown } from "./GraphTypeDropdown";
import { MonthNavigator } from "./MonthNavigator";
import { CategoryTable, PlantTable, TableCard, TechnologyTable, VcTable } from "./SupplyTables";
import { WeekNavigator } from "./WeekNavigator";
import { defaultSeason, seasonDates, seasonKey, useSeasons } from "@/lib/seasonDemand";
import { GRAPH_TYPES, currentBlock, fromApiDay, getWeekRange, isGraphType, todayIso, isIsoDate, isMonthParam, isoOf, monthDays, monthParam, monthStart, parseIso, plantChartDay, vcChartDay, type SupplyGraphType } from "./weekSupplyData";

export type SupplyPeriodKind = "day" | "week" | "month" | "year";

/** ‹ 2026 › — one calendar year at a time; › stops at the current year. */
export function YearNavigator({ year, onShift, canNext }: { year: number; onShift: (dir: -1 | 1) => void; canNext: boolean }) {
  const btn = "grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div className="inline-flex items-center gap-1 rounded-[10px] border bg-card p-0.5 text-[12px]">
      <button type="button" aria-label="Previous year" className={btn} onClick={() => onShift(-1)}><ChevronLeft className="h-3.5 w-3.5" /></button>
      <span className="min-w-[9.5rem] whitespace-nowrap px-2 text-center font-semibold">{year === istNow().getFullYear() ? "Current Year, " : ""}{year} (Jan – Dec)</span>
      <button type="button" aria-label="Next year" className={btn} disabled={!canNext} onClick={() => onShift(1)}><ChevronRight className="h-3.5 w-3.5" /></button>
    </div>
  );
}

// Graph types per period page: Category and Technology everywhere; Week / Month ahead also Variable
// Cost and Plant-wise (plant-supply/new-avg-supply). Year and Day have no variable-cost data here.
const typesOf = (kind: SupplyPeriodKind) =>
  GRAPH_TYPES.filter((g) => g.id === "category" || g.id === "technology" || ((kind === "week" || kind === "month" || kind === "year") && (g.id === "vc" || g.id === "plants")));

/** Supply Availability · Week / Month / Year ahead on the Planning horizon: the Day-ahead page
 *  (Supply by Category or by Technology — one at a time, picked with the Graph Type dropdown like the
 *  week / month grids — with its distribution table at the picked block), filling the window,
 *  for the period's average day — every series averaged block by block over the period's days
 *  from plant-supply/by-category (cached in IndexedDB, Sync re-checks the API). Weeks and months
 *  are in the URL like the grid / calendar (forward up to the next one); years are calendar years. */
export function SupplyPeriodPage({ kind }: { kind: SupplyPeriodKind }) {
  const dispatch = useAppDispatch();
  const { period, periodLoading, periodError, day: dayDetail, dayDate, dayLoading, dayError } = useAppSelector((state) => state.supply);
  const search = useSearch({ strict: false }) as { date?: string; week?: string; month?: string; type?: string };
  const navigate = useNavigate();
  const [year, setYear] = useState(() => istNow().getFullYear());
  // Year ahead: Year wise (the year's average, as before) or Season wise — one season of the year
  // (plant-supply/season-supply), the current one by default. The Season filter is always shown here
  // but applies only on Season wise, as on the Demand page.
  const [scope, setScope] = useState<"year" | "season">("year");
  const seasons = useSeasons(kind === "year" ? { from: `${year}-01-01`, to: `${year}-12-31` } : null);
  const [pickedSeason, setPickedSeason] = useState<string | null>(null);
  const shownSeason = kind === "year" ? seasons.find((s) => seasonKey(s) === pickedSeason) ?? defaultSeason(seasons) : null;
  const season = scope === "season" ? shownSeason : null;
  // Graph Type in the URL (?type=), like the week / month grids.
  const graphTypes = typesOf(kind);
  // Week / Month / Year: the API's own period average (avg-supply; Variable Cost / Plant-wise from new-avg-supply).
  const avgKind = kind === "week" || kind === "month" || kind === "year";
  const withVc = avgKind;
  const type: SupplyGraphType = isGraphType(search.type) && graphTypes.some((g) => g.id === search.type) ? search.type : "category";
  const setType = (t: string) => navigate({ to: ".", search: (p: Record<string, unknown>) => ({ ...p, type: t }), replace: true });

  const { fromIso: periodFrom, toIso: periodTo, nav } = useMemo(() => {
    if (kind === "day") {
      const today = todayIso(), t = parseIso(today); t.setDate(t.getDate() + 1);
      const tomorrow = isoOf(t);
      const date = isIsoDate(search.date) ? (search.date > tomorrow ? tomorrow : search.date) : today;
      const setDate = (iso: string) => navigate({ to: ".", search: (p: Record<string, unknown>) => ({ ...p, date: iso }), replace: true });
      return { fromIso: date, toIso: date, nav: <DayNavigator date={date} onChange={setDate} canNext={date < tomorrow} /> };
    }
    if (kind === "week") {
      // Opens on next week; forward up to 2 weeks after it; back as far as there is data.
      const cur = getWeekRange(istNow()).monday;
      const next = new Date(cur); next.setDate(next.getDate() + 7);
      const max = new Date(cur); max.setDate(max.getDate() + 21);
      let mon = isIsoDate(search.week) ? getWeekRange(parseIso(search.week)).monday : next;
      if (mon > max) mon = max;
      const days = getWeekRange(mon).days;
      const shift = (dir: -1 | 1) => { const d = new Date(mon); d.setDate(d.getDate() + dir * 7); navigate({ to: ".", search: (p: Record<string, unknown>) => ({ ...p, week: isoOf(d) }), replace: true }); };
      return { fromIso: isoOf(days[0]), toIso: isoOf(days[6]), nav: <WeekNavigator monday={mon} canNext={mon < max} onShift={shift} /> };
    }
    if (kind === "month") {
      // Opens on next month; forward up to 3 months after it; back as far as there is data.
      const cur = monthStart(istNow());
      const next = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
      const max = new Date(cur.getFullYear(), cur.getMonth() + 4, 1);
      let first = isMonthParam(search.month) ? parseIso(search.month + "-01") : next;
      if (first > max) first = max;
      const days = monthDays(first);
      const shift = (dir: -1 | 1) => navigate({ to: ".", search: (p: Record<string, unknown>) => ({ ...p, month: monthParam(new Date(first.getFullYear(), first.getMonth() + dir, 1)) }), replace: true });
      return { fromIso: isoOf(days[0]), toIso: isoOf(days[days.length - 1]), nav: <MonthNavigator first={first} canNext={first < max} onShift={shift} /> };
    }
    // Calendar years: back as far as there is data, forward to next year (its forecast supply).
    const maxYear = istNow().getFullYear() + 1;
    return {
      fromIso: `${year}-01-01`, toIso: `${year}-12-31`,
      nav: <YearNavigator year={year} canNext={year < maxYear} onShift={(dir) => setYear((y) => Math.min(maxYear, y + dir))} />,
    };
  }, [kind, year, search.date, search.week, search.month, navigate]);
  // Season wise: the season's own dates.
  const fromIso = season?.from ?? periodFrom, toIso = season?.to ?? periodTo;
  const seasonArg = season ? { code: season.code, year: season.year } : undefined;

  useEffect(() => {
    if (kind === "day") dispatch(fetchDayPlantSupply({ date: fromIso }));
    // Week / Month / Year: the API's own average (plant-supply/avg-supply, data_id 102120 / 102130 / 102140).
    else if (kind === "week" || kind === "month" || kind === "year") dispatch(fetchPeriodAvgSupply({ data_id: AVG_SUPPLY_ID[kind], from_date: fromIso, to_date: toIso, withVc, season: seasonArg }));
    else dispatch(fetchPeriodPlantSupply({ from_date: fromIso, to_date: toIso }));
  }, [dispatch, kind, fromIso, toIso, withVc, seasonArg?.code, seasonArg?.year]); // eslint-disable-line react-hooks/exhaustive-deps
  const syncDb = useCallback(async () => {
    const args = { from_date: fromIso, to_date: toIso, sync: true };
    const r = await (kind === "week" || kind === "month" || kind === "year" ? dispatch(fetchPeriodAvgSupply({ ...args, data_id: AVG_SUPPLY_ID[kind], withVc, season: seasonArg })) : dispatch(fetchPeriodPlantSupply(args))).unwrap();
    return r.changed;
  }, [dispatch, kind, fromIso, toIso, withVc, seasonArg?.code, seasonArg?.year]); // eslint-disable-line react-hooks/exhaustive-deps

  // The tables follow the picked block, which starts at the current one.
  const [block, setBlock] = useState(currentBlock);
  // Day ahead: the date's own data; Week / Month / Year: the period's average day.
  const ready = kind === "day" ? dayDate === fromIso && !dayLoading : period?.from === fromIso && period?.to === toIso && !periodLoading;
  const error = kind === "day" ? dayError : periodError;
  const loading = !ready && !error;
  const api = !ready ? null : kind === "day" ? dayDetail : period!.detail;
  const nDays = ready && kind !== "day" ? period!.days : 0;

  // Series with a value anywhere in the average day, in API order (central then state for Category).
  const catNames = useMemo(() => (api ? api.category.filter((s) => s.data.some((v) => v)).map((s) => s.name) : []), [api]);
  const techNames = useMemo(() => (api ? api.technology.filter((s) => s.data.some((v) => v)).map((s) => s.name) : []), [api]);
  const catDay = useMemo(() => (api ? fromApiDay({ date: api.date, series: api.category, demand: api.demand }, catNames) : null), [api, catNames]);
  const techDay = useMemo(() => (api ? fromApiDay({ date: api.date, series: api.technology, demand: api.demand }, techNames) : null), [api, techNames]);
  // Week / Month: Variable Cost bands and Plant-wise SG (the period's average).
  const { day: vcDay, names: vcNames } = useMemo(() => vcChartDay(api, api?.date ?? fromIso), [api, fromIso]);
  const plantDay = useMemo(() => plantChartDay(api, api?.date ?? fromIso), [api, fromIso]);

  // Day ahead: solid up to the current block today, dotted ahead. An average day: solid all through.
  const [nowBlock, setNowBlock] = useState(currentBlock);
  useEffect(() => {
    if (kind !== "day") return;
    const id = window.setInterval(() => setNowBlock(currentBlock()), 30_000);
    return () => window.clearInterval(id);
  }, [kind]);
  const today = todayIso();
  const common = kind === "day"
    ? { isToday: fromIso === today, isPast: fromIso < today, currentBlock: nowBlock }
    // An average day: solid for the current and past weeks / months / years; dotted for one that
    // hasn't started yet (a forecast), like the days after today on Day ahead.
    : { isToday: false, isPast: fromIso <= today, currentBlock: block };
  const avg = (season ? ` · ${season.name} (${seasonDates(season.from, season.to)})` : "") + (nDays ? ` · ${nDays}-day average` : "");
  const rows: Record<string, { chart: ReactNode; table: ReactNode }> = {
    category: {
      chart: <DaySupplyChartCard title={`Supply by Category${avg}`} type="category" day={catDay} names={catNames} isLoading={loading} {...common} />,
      table: <TableCard title="Category Wise Distribution">{loading ? <TableSkeleton /> : <CategoryTable detail={api} block={block} />}</TableCard>,
    },
    technology: {
      chart: <DaySupplyChartCard title={`Supply by Technology${avg}`} type="technology" day={techDay} names={techNames} isLoading={loading} {...common} />,
      table: <TableCard title="Technology Wise Distribution">{loading ? <TableSkeleton /> : <TechnologyTable detail={api} block={block} />}</TableCard>,
    },
    vc: {
      chart: <DaySupplyChartCard title={`Supply by Variable Cost${avg}`} type="vc" day={vcDay} names={vcNames} isLoading={loading} {...common} />,
      table: <TableCard title="Variable Cost (VC) Distribution">{loading ? <TableSkeleton /> : <VcTable detail={api} block={block} />}</TableCard>,
    },
    // Plant-wise SG is the period's average per plant, not per block, so it has no block picker.
    plants: {
      chart: <DaySupplyChartCard title={`Plant-wise SG & Cumulative vs Demand${avg}`} type="plants" day={plantDay} isLoading={loading} {...common} />,
      table: <TableCard title={`Plant Generation${avg}`}>{loading ? <TableSkeleton /> : <PlantTable detail={api} />}</TableCard>,
    },
  };
  const row = rows[type] ?? rows.category;

  // Fill the window below the page's top edge; negative margins take back most of the page padding.
  const rootRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(240);
  useLayoutEffect(() => {
    const measure = () => { if (rootRef.current) setTop(rootRef.current.getBoundingClientRect().top + window.scrollY); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  return (
    <div
      ref={rootRef}
      className="-mx-2 -mt-4 flex min-h-[560px] flex-col gap-2 rounded-[10px] border bg-card p-2 lg:-mx-6"
      // The bottom margin cancels the page's bottom padding so the page itself doesn't scroll.
      style={{ height: `calc(100vh - ${top}px - 8px)`, marginBottom: -72 }}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <GraphTypeDropdown value={type} onChange={setType} options={graphTypes} />
        <div className="flex flex-wrap items-center gap-2">
          {kind === "year" && (
            <>
              <select aria-label="View" value={scope} onChange={(e) => setScope(e.target.value as "year" | "season")}
                className="h-8 rounded-md border bg-card px-2 text-[12px] font-semibold">
                <option value="year">Year wise</option>
                <option value="season">Season wise</option>
              </select>
              <select aria-label="Season" value={shownSeason ? seasonKey(shownSeason) : ""} onChange={(e) => setPickedSeason(e.target.value)}
                disabled={scope !== "season" || !seasons.length} title={scope === "season" ? undefined : "Choose Season wise in View to use it"}
                className="h-8 rounded-md border bg-card px-2 text-[12px] font-semibold disabled:opacity-50">
                {!seasons.length && <option value="">Loading…</option>}
                {seasons.map((s) => <option key={seasonKey(s)} value={seasonKey(s)}>{`${s.name} (${seasonDates(s.from, s.to)})`}</option>)}
              </select>
            </>
          )}
          {nav}
          {type !== "plants" && <BlockSelect block={block} onChange={setBlock} />}
          {kind !== "day" && <SyncDbButton onSync={syncDb} />}
        </div>
      </div>
      {error && <p className="shrink-0 text-[12px] text-destructive">{error}</p>}
      {ready && !api && !error && <p className="shrink-0 text-[12px] text-muted-foreground">No supply data for this {kind === "day" ? "date" : kind}.</p>}
      {/* The one graph and its table fill the rest of the window; on narrow screens they stack. */}
      <div className="grid min-h-0 flex-1 gap-2 lg:grid-cols-[minmax(0,2.7fr)_minmax(0,1fr)] max-lg:grid-rows-[420px_minmax(320px,auto)] max-lg:overflow-auto">
        {row.chart}
        {row.table}
      </div>
    </div>
  );
}

const TableSkeleton = () => (
  <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-7 animate-pulse rounded bg-muted" />)}</div>
);
