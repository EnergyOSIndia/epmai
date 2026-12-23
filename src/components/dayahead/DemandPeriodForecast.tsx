// Demand · Day / Week / Month / Year ahead on the Planning horizon: the Day-ahead Forecast layout
// (KPI row with the period control, 96-block forecast chart, weather card, error analysis, period
// breakdown) for one period, from the mean-demand-forecast API only — the period's saved System
// (and Manual) 96-block line; actual, MAPE, roastering and UDM appear once the period is over.
// Periods are the API's: a date, a Mon–Sun week, a calendar month, a calendar year.
// Real-time and Intra-day show the same day forecast (the API has no separate forecast for them):
// Intra-day for yesterday / today / tomorrow (today by default), Real-time for today up to the
// current block (it follows the clock).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { istNow } from "@/data/engine";
import { cn } from "@/lib/utils";
import { cv } from "@/components/chart/colors";
import { blockTime, buildActuals, errorBuckets, kpisOf, periodsOf, todayIso, useWeather, useWeatherAverage } from "@/lib/dayahead";
import {
  currentBlock, getWeekRange, isIsoDate, isMonthParam, isoOf, monthDays, monthLabel, monthParam, monthStart, parseIso, weekLabel,
} from "@/components/weeksupply/weekSupplyData";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { fetchMeanDemandForecast } from "@/store/slice/demandApiSlice";
import { ErrorAnalysisTable } from "./ErrorAnalysisTable";
import { ForecastChart } from "./ForecastChart";
import { ForecastDateControl } from "./ForecastDateControl";
import { KpiCard } from "./KpiCard";
import { PeriodBreakdown } from "./PeriodBreakdown";
import { RegionFilters } from "./RegionFilters";
import { WeatherCard } from "./WeatherCard";
import { ZONES, discomName, useDivisions, useZoneLine, useZoneWeather, type ZoneId } from "@/lib/zoneDemand";
import { defaultSeason, seasonKey, useSeasonForecast, useSeasonWeather, useSeasons } from "@/lib/seasonDemand";
import { discomCode, discomText, useDiscomNames } from "@/lib/locations";

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "1 – 31 Dec 2026" / "1 Jan – 28 Feb 2027": a season's dates. */
const seasonDates = (from: string, to: string) => {
  const [fy, fm, fd] = from.split("-").map(Number), [ty, tm, td] = to.split("-").map(Number);
  return fy === ty && fm === tm ? `${fd} – ${td} ${MON3[tm - 1]} ${ty}` : `${fd} ${MON3[fm - 1]}${fy === ty ? "" : ` ${fy}`} – ${td} ${MON3[tm - 1]} ${ty}`;
};

const n2 = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const card = "min-h-0 rounded-xl border bg-card p-3";

export type PeriodKind = "day" | "week" | "month" | "year" | "longterm" | "intraday" | "realtime";
const DATA_ID: Record<PeriodKind, number> = { day: 102110, week: 102120, month: 102130, year: 102140, longterm: 102150, intraday: 102100, realtime: 102110 };
// The saved long-term period (mean-demand-forecast accepts only this whole range for 102150).
const LT_FROM = "2026-11-01", LT_TO = "2031-10-31";
const NAME: Record<PeriodKind, string> = { day: "Day", week: "Week", month: "Month", year: "Year", longterm: "Long-Term", intraday: "Intra-day", realtime: "Real-time" };

/** Week / Month / Year card in the KPI row (where Day ahead has its date): ← label →. */
export function PeriodControl({ title, label, onShift, canNext, canPrev = true }: { title: string; label: string; onShift: (dir: -1 | 1) => void; canNext: boolean; canPrev?: boolean }) {
  const btn = "grid h-7 w-7 shrink-0 place-items-center rounded-md border bg-card text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40";
  return (
    <KpiCard title={title} className="bg-muted/60">
      <div className="mt-1.5 flex items-center gap-2">
        <button type="button" aria-label="Previous" className={btn} disabled={!canPrev} onClick={() => onShift(-1)}><ArrowLeft className="h-3.5 w-3.5" /></button>
        <span className="num whitespace-nowrap text-[13px] font-semibold">{label}</span>
        <button type="button" aria-label="Next" className={btn} disabled={!canNext} onClick={() => onShift(1)}><ArrowRight className="h-3.5 w-3.5" /></button>
      </div>
    </KpiCard>
  );
}

export function DemandPeriodForecast({ kind }: { kind: PeriodKind }) {
  const dispatch = useAppDispatch();
  const { mean, meanLoading, meanError } = useAppSelector((s) => s.demand);
  const search = useSearch({ strict: false }) as { week?: string; month?: string };
  const navigate = useNavigate();
  // Day ahead opens on tomorrow (forward up to today + 7); Intra-day / Real-time on today.
  const [day, setDay] = useState(() => {
    if (kind !== "day") return todayIso();
    const t = parseIso(todayIso()); t.setDate(t.getDate() + 1); return isoOf(t);
  });
  const [year, setYear] = useState(() => istNow().getFullYear());
  const [location, setLocation] = useState("BH_AL");
  // Year ahead / Long term: Year wise (the year / long-term average, as before) or Season wise — one
  // season of the year (Year ahead: G1 … G9 of the shown year; Long term: its first Nov – Oct year),
  // the current one by default. Season wise drives the whole page: forecast, KPIs, error analysis,
  // period breakdown and the season's average weather (Madhya Pradesh only: the season APIs have no
  // discom / division).
  const scopeOn = kind === "year" || kind === "longterm";
  const [scope, setScope] = useState<"year" | "season">("year");
  const seasonMode = scopeOn && scope === "season";
  // The Season filter is always shown on these two horizons, but it applies only on Season wise.
  const seasonRange = !scopeOn ? null : kind === "year" ? { from: `${year}-01-01`, to: `${year}-12-31` } : { from: LT_FROM, to: "2027-10-31" };
  const seasons = useSeasons(seasonRange);
  const [pickedSeason, setPickedSeason] = useState<string | null>(null);
  const shownSeason = scopeOn ? seasons.find((s) => seasonKey(s) === pickedSeason) ?? defaultSeason(seasons) : null;
  const season = seasonMode ? shownSeason : null;
  // Region (Intra-day / Day / Week / Month ahead): Madhya Pradesh (the state, as before) or one zone.
  // Always opens on Madhya Pradesh.
  // Year ahead / Long term too: the discom and division APIs take data_id 102140 / 102150.
  const regionOn = kind !== "realtime";
  const [region, setRegion] = useState<"mp" | ZoneId>("mp");
  // Refresh button on the chart: re-asks the APIs (e.g. after a Manual saved on Tune up).
  const [refreshN, setRefreshN] = useState(0);
  const zone: ZoneId | null = regionOn && region !== "mp" && !seasonMode ? region : null;
  // Day ahead goes one level further: State → Zone → Division (a zone's CZ01 / CZ02 / CZ03 …,
  // division-demand/*). The division resets whenever the zone changes.
  // Every horizon with the region pickers gets the full Country → State → Discom → Division set.
  const divisionOn = regionOn;
  const [division, setDivision] = useState<number | null>(null);
  const pickRegion = (v: "mp" | ZoneId) => { setRegion(v); setDivision(null); };
  const divisions = useDivisions(divisionOn ? zone : null);
  const divisionId = divisionOn && zone && division && divisions.some((d) => d.location_id === division) ? division : null;
  const divisionCode = divisionId ? divisions.find((d) => d.location_id === divisionId)?.division ?? String(divisionId) : null;
  // Real-time: the current block, kept up to date (checked every 30 s).
  const [nowB, setNowB] = useState(currentBlock);
  useEffect(() => {
    if (kind !== "realtime") return;
    const id = window.setInterval(() => setNowB(currentBlock()), 30_000);
    return () => window.clearInterval(id);
  }, [kind]);
  const dayLike = kind === "day" || kind === "intraday" || kind === "realtime";

  // The shown period, as the API defines them: a date (up to a week ahead), a Mon–Sun week and a
  // calendar month (up to the next one, in the URL like the grid / calendar), a calendar year.
  const { fromIso, toIso, control } = useMemo((): { fromIso: string; toIso: string; control: ReactNode } => {
    if (kind === "intraday") {
      // Yesterday, today or tomorrow; today by default.
      const t = parseIso(todayIso()), lo = new Date(t), hi = new Date(t);
      lo.setDate(t.getDate() - 1); hi.setDate(t.getDate() + 1);
      const min = isoOf(lo), max = isoOf(hi);
      const d = day < min ? min : day > max ? max : day;
      return { fromIso: d, toIso: d, control: <ForecastDateControl date={d} onChange={setDay} min={min} max={max} /> };
    }
    if (kind === "realtime") {
      const t = todayIso();
      return {
        fromIso: t, toIso: t,
        control: <KpiCard title="Real time" className="bg-muted/60" value={`Block ${nowB + 1}`} caption={`Today · till ${blockTime(nowB)}`} />,
      };
    }
    if (kind === "day") {
      const max = new Date(istNow()); max.setDate(max.getDate() + 7);
      return { fromIso: day, toIso: day, control: <ForecastDateControl date={day} onChange={setDay} max={isoOf(max)} /> };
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
      return { fromIso: isoOf(days[0]), toIso: isoOf(days[6]), control: <PeriodControl title="Forecast week" label={weekLabel(mon)} onShift={shift} canNext={mon < max} /> };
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
      return { fromIso: isoOf(days[0]), toIso: isoOf(days[days.length - 1]), control: <PeriodControl title="Forecast month" label={monthLabel(first)} onShift={shift} canNext={first < max} /> };
    }
    if (kind === "longterm") {
      // mean-demand-forecast averages only a whole saved long-term period (one so far).
      return { fromIso: LT_FROM, toIso: LT_TO, control: <PeriodControl title="Forecast period" label="2026 – 2031 (Nov – Oct)" onShift={() => {}} canNext={false} canPrev={false} /> };
    }
    const maxYear = istNow().getFullYear() + 1;
    return {
      fromIso: `${year}-01-01`, toIso: `${year}-12-31`,
      control: <PeriodControl title="Forecast year" label={`${year} (Jan – Dec)`} onShift={(dir) => setYear((y) => Math.min(maxYear, y + dir))} canNext={year < maxYear} />,
    };
  }, [kind, day, year, search.week, search.month, navigate, nowB]);

  const dataId = DATA_ID[kind];
  useEffect(() => { dispatch(fetchMeanDemandForecast({ data_id: dataId, from_date: fromIso, to_date: toIso })); }, [dispatch, dataId, fromIso, toIso, refreshN]);
  // A Refresh keeps the current data on screen (the chart's refresh icon spins) instead of the full-page loader:
  // data for these same dates counts as ready even while the new request is running.
  const stateReady = mean?.dataId === dataId && mean.from === fromIso && mean.to === toIso;
  const sf = useSeasonForecast(season, refreshN);
  const data = seasonMode ? sf.data : stateReady ? mean : null;
  // A zone: zone-demand/data (Intra-day, Day ahead) or zone-demand/average (Week, Month) instead.
  // A discom / division: every line from its own API (zone-demand/* or division-demand/*) —
  // System and Actual / UDM / MAPE with forecasted_by=System, the saved Manual with forecasted_by=Manual.
  const zl = useZoneLine(zone, dataId, fromIso, toIso, divisionId, "System", refreshN);
  const zm = useZoneLine(zone, dataId, fromIso, toIso, divisionId, "Manual", refreshN);
  const ready = seasonMode ? !!season && !sf.loading : zone ? !zl.loading && !zm.loading : stateReady;
  const loadError = seasonMode ? sf.error : zone ? zl.error : meanError;

  // The API's lines: System is the forecast; Manual joins it on the chart once actuals exist.
  // A zone / division has no Roastering.
  // Manual counts only when the API returned a Manual forecast that differs from System (no rows saved
  // = no Manual line).
  const zoneMan = zone && zm.line && zl.line && zm.line.forecast.some((v, k) => Math.abs(v - zl.line!.forecast[k]) > 1e-6) ? zm.line : null;
  const sys = zone ? zl.line : data?.system ?? null, man = zone ? zoneMan : data?.manual ?? null;
  const forecast = sys?.forecast ?? man?.forecast ?? null;
  const base = sys ?? man;
  const actuals = useMemo(() => (forecast && base ? buildActuals(forecast, { actual: base.actual, mape: base.mape, roastering: base.roastering, udm: base.udm, manual: sys && man ? man.forecast : null }) : null), [forecast, base, sys, man]);
  // Real-time: everything up to the current block only (the chart stops there too).
  const upTo = kind === "realtime" ? nowB : undefined;
  const k = useMemo(() => (forecast ? kpisOf(upTo == null ? forecast : forecast.slice(0, upTo + 1)) : null), [forecast, upTo]);
  const periods = useMemo(() => {
    if (!forecast) return null;
    if (upTo == null) return periodsOf(forecast);
    // Only the periods that have started, over their blocks so far.
    return periodsOf(forecast.slice(0, upTo + 1)).filter((p) => p.from <= upTo);
  }, [forecast, upTo]);
  // Error bands: share of blocks in each MAPE band, from the API's per-block MAPE.
  const cut = (a: number[]) => (upTo == null ? a : a.slice(0, upTo + 1));
  // The API's own mape_error_ranges when it sends them (the whole period); else counted here from the
  // per-block MAPE (Real-time, up to the current block, always counts here).
  const systemBands = useMemo(() => (upTo == null && base?.errorRanges ? base.errorRanges : base?.mape ? errorBuckets(cut(base.mape), 1) : null), [base, upTo]); // eslint-disable-line react-hooks/exhaustive-deps
  const manualBands = useMemo(() => (sys && upTo == null && man?.errorRanges ? man.errorRanges : sys && man?.mape ? errorBuckets(cut(man.mape), 0.5) : null), [sys, man, upTo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Weather: today when it falls in the shown period, else the period's first day.
  const today = todayIso();
  const wxDate = today >= fromIso && today <= toIso ? today : fromIso;
  // Week / Month ahead: the period's average weather (weather/multi/average); else the date's.
  // The API averages only periods that have started — for a future week / month (no locations
  // back) the card falls back to the date's weather forecast, as before.
  const dayWeather = useWeather(wxDate);
  const avgWeather = useWeatherAverage(fromIso, toIso, kind === "week" || kind === "month");
  const periodWx = (kind === "week" || kind === "month") && (avgWeather.loading || avgWeather.locations.length > 0);
  // A division: its own weather (weather/division); a discom: weather/zone.
  // weather/zone and weather/division have no year (102140): Year ahead keeps the state's weather card.
  const wxZone = kind === "year" || kind === "longterm" ? null : zone;
  const zwx = useZoneWeather(wxZone, dataId, fromIso, toIso, divisionId);
  const zoneWeather = useMemo(() => ({
    locations: wxZone ? [wxZone] : [], days: wxZone && zwx.day ? { [wxZone]: zwx.day } : {}, loading: zwx.loading, error: null,
  }), [wxZone, zwx.day, zwx.loading]);
  const seasonWeather = useSeasonWeather(season);
  const weather = seasonMode ? seasonWeather : wxZone ? zoneWeather : periodWx ? avgWeather : dayWeather;
  const wxDay = wxZone ? zwx.day : weather.days[location];
  // MP's three zones are its three discoms (Poorv / Madhya / Paschim Kshetra): "East Discom (ED)".
  // Discom names as the APIs give them ("MP Poorv Kshetra (EZ)"); the fixed ones until they load.
  const discomNames = useDiscomNames();
  const discomOf = (z: (typeof ZONES)[number]) => discomText(discomNames, z.id, discomName(z.id));
  const zoneName = (id: string) => { const z = ZONES.find((x) => x.id === id); return z ? discomOf(z) : id; };
  // The weather card's name: the division's when one is picked ("East Discom (ED) · ED02").
  const wxName = (id: string) => zoneName(id) + (divisionCode ? ` · ${divisionCode}` : "");

  // Region pickers in the KPI row, where the Region widget was. Day ahead: four cards — Country
  // (India) → State (Madhya Pradesh) → Zone → Division — each listing the level under the one above.
  // The other horizons: one Region card (Madhya Pradesh or a zone).
  const regionCard = !regionOn ? null : (
    <RegionFilters region={seasonMode ? "mp" : region} onRegion={pickRegion} division={seasonMode ? null : divisionId} onDivision={setDivision} divisions={divisions}
      locked={seasonMode ? "Season wise is for Madhya Pradesh only" : undefined} />
  );
  // Year ahead / Long term: View (Year wise / Season wise) and, season wise, the Season.
  const fsel = "mt-1.5 h-7 w-full min-w-0 rounded-md border bg-card px-1.5 text-[12px] font-semibold";
  const scopeCards = !scopeOn ? null : (
    <>
      <KpiCard title="View" className="bg-muted/60">
        <select aria-label="View" value={scope} className={fsel}
          onChange={(e) => { const v = e.target.value as "year" | "season"; setScope(v); if (v === "season") { setRegion("mp"); setDivision(null); } }}>
          <option value="year">Year wise</option>
          <option value="season">Season wise</option>
        </select>
      </KpiCard>
      <KpiCard title="Season" className="bg-muted/60">
          <select aria-label="Season" value={shownSeason ? seasonKey(shownSeason) : ""} onChange={(e) => setPickedSeason(e.target.value)}
            className={cn(fsel, "disabled:opacity-50")} disabled={!seasonMode || !seasons.length} title={seasonMode ? undefined : "Choose Season wise in View to use it"}>
            {!seasons.length && <option value="">Loading…</option>}
            {seasons.map((s) => <option key={seasonKey(s)} value={seasonKey(s)}>{`${s.name} (${seasonDates(s.from, s.to)})`}</option>)}
          </select>
      </KpiCard>
    </>
  );
  // 5 KPIs + the pickers + the date control in one row.
  // Day ahead shows no KPI cards: only Country, State, Zone, Division and the date.
  const kpiGrid = cn("grid shrink-0 grid-cols-2 gap-2.5 md:grid-cols-3", !regionOn ? "xl:grid-cols-6" : !divisionOn ? "xl:grid-cols-7" : scopeOn ? "md:grid-cols-7" : "md:grid-cols-5");

  // Fill the viewport below the page's own top edge, so nothing scrolls.
  const rootRef = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(240);
  useLayoutEffect(() => {
    const measure = () => { if (rootRef.current) setTop(rootRef.current.getBoundingClientRect().top + window.scrollY); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const name = NAME[kind];
  const title = kind === "intraday" || kind === "realtime"
    ? `96-Block ${name} Forecast` + (kind === "realtime" ? ` · till ${blockTime(nowB)}` : "")
    : kind === "longterm" ? "96-Block Long-Term Forecast" + (!zone && data?.period ? ` · ${data.period}` : "")
    : `96-Block ${name}-Ahead Forecast` + (!zone && kind !== "day" && data?.period ? ` · ${data.period}` : "");
  const shownTitle = seasonMode && season ? `96-Block Season Forecast · ${season.name} (${seasonDates(season.from, season.to)})`
    : zone ? `${title} · ${zoneName(zone)}${divisionCode ? ` · ${divisionCode}` : ""}` : title;
  const mapeNote = base?.periodMape != null ? ` · MAPE ${base.periodMape.toFixed(2)}%` : "";

  let body: ReactNode;
  if (!ready && !loadError) {
    const blk = "animate-pulse rounded-xl bg-muted";
    body = (
      <>
        <div className={kpiGrid}>
          {!divisionOn && Array.from({ length: 5 }, (_, i) => <div key={i} className={cn(blk, "h-[74px]")} />)}
          {regionCard}
          {scopeCards}
          {control}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-12">
          <div className="flex min-h-0 flex-col gap-2.5 lg:col-span-8"><div className={cn(blk, "flex-1")} /><div className={cn(blk, "flex-1")} /></div>
          <div className={cn(blk, "lg:col-span-4")} />
        </div>
      </>
    );
  } else if (!forecast || !k || !periods) {
    body = (
      <>
        <div className={kpiGrid}>
          {!divisionOn && ["Total energy", "Peak demand", "Min demand", "Average demand", "Temp range"].map((t) => <KpiCard key={t} title={t} value={null} />)}
          {regionCard}
          {scopeCards}
          {control}
        </div>
        <EmptyState card>{loadError ?? (seasonMode ? `No season forecast is saved for ${season?.name ?? "this season"}.` : null) ?? `No ${zone ? (divisionCode ?? zoneName(zone)) + " " : ""}${dayLike ? "day-ahead" : kind === "longterm" ? "long-term" : name.toLowerCase() + "-ahead"} forecast is saved for this ${dayLike ? "date" : kind === "longterm" ? "period" : kind}.`}</EmptyState>
      </>
    );
  } else {
    body = (
      <>
        <div className={kpiGrid}>
          {!divisionOn && (<>
          <KpiCard title="Total energy" strip={cv("--c-isgs")} value={n2(k.total) + " MWh"} caption={`${upTo == null ? 96 : upTo + 1} blocks summed` + mapeNote} />
          <KpiCard title="Peak demand" strip={cv("--neg")} value={n2(k.peak) + " MW"} caption={`Block ${k.peakB + 1} • ${blockTime(k.peakB)}`} />
          <KpiCard title="Min demand" strip={cv("--demand")} value={k.min.toFixed(2) + " MW"} caption="Lowest 15-min block" />
          <KpiCard title="Average demand" strip={cv("--c-ipp")} value={k.avg.toFixed(2) + " MW"} caption="Mean 15-min block" />
          <KpiCard title="Temp range" strip={cv("--c-hydro")} value={wxDay ? `${Math.min(...wxDay.temps).toFixed(1)}°—${Math.max(...wxDay.temps).toFixed(1)}°C` : null} caption={zone ? `${discomCode(discomNames, zone, ZONES.find((z) => z.id === zone)?.code ?? zone)} weather` : "weather forecast"} />
          </>)}
          {regionCard}
          {scopeCards}
          {control}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-12">
          <div className="flex min-h-0 flex-col gap-2.5 lg:col-span-8">
            <div className={cn(card, "flex-1")}>
              <ForecastChart forecast={forecast} actuals={actuals} date={dayLike ? fromIso : kind} title={shownTitle} upTo={upTo} noRoast={!!zone}
                onRefresh={() => setRefreshN((n) => n + 1)} refreshing={zone ? zl.refreshing || zm.refreshing : meanLoading} />
            </div>
            <div className={cn(card, "flex-1")}>
              {/* An average day isn't "today": it shows its peak, with no "now" marker. */}
              {wxZone ? (
                // A zone: its own weather (weather/zone), no city list.
                <WeatherCard weather={weather} date={dayLike ? wxDate : `avg:${fromIso}`} location={wxZone} onLocation={() => {}} label={wxName} emptyText="No data available" />
              ) : (
                <WeatherCard weather={weather} date={seasonMode ? `avg:${season?.from ?? fromIso}` : periodWx ? `avg:${fromIso}` : wxDate} location={location} onLocation={setLocation}
                  emptyText={seasonMode ? "No weather for this season yet." : undefined} />
              )}
            </div>
          </div>
          <div className={cn(card, "flex flex-col gap-3 lg:col-span-4")}>
            <div className="min-h-0 flex-1">
              <ErrorAnalysisTable system={systemBands} manual={manualBands} />
            </div>
            <div className="border-t" />
            <div className="min-h-0 flex-1"><PeriodBreakdown rows={periods} /></div>
          </div>
        </div>
      </>
    );
  }

  return (
    // Whole window width like Market Intelligence's Market Detail: the side margins take back most of the page padding.
    <div ref={rootRef} className="-mx-2 flex min-h-[640px] flex-col gap-2.5 lg:-mx-6" style={{ height: `calc(100vh - ${top}px - 16px)`, marginTop: -16, marginBottom: -64 }}>
      {body}
    </div>
  );
}
