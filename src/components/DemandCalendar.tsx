/* UP DC Demand Calendar — Month section.
 *
 * Ported from the standalone prototype (Downloads/UP DC Demand Calendar) into the EPM app.
 * Shown for the Demand module at the Month horizon. Real UP declared-capacity / demand data
 * (Apr 2018 – Apr 2019) lives in public/dc and is fetched at runtime. Five modes:
 *   dem   — demand met per block (calendar grid)
 *   src   — a chosen plant / category per block (calendar grid; plant files load on demand)
 *   stack — declared-capacity supply stack + demand line (calendar grid)
 *   sur   — surplus / deficit per block (calendar grid)
 *   mheat — blockwise surplus / deficit heatmap for the whole month
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { groupsFor, splitByGroup, type Group, type GroupBy } from "@/features/loadgrid/breakdown";
import { GraphTypeSelect } from "@/features/loadgrid/GraphTypeSelect";
import type { Season } from "@/store/features/demandTypes";
import { niceStep, linePath, areaPath, singleStats as sStats, type Geom } from "@/lib/chartMath";
import { blockTime as bt } from "@/lib/blocks";
import { KpiStrip } from "@/components/KpiStrip";
import { cssv, fmt, kf, stacks, fillToZero, tail, calcBoxStats, type SeasonDef, seasonMonths, seasonOf, SEASONS_DEF, hx, cvFallback } from "./demandCalendar/helpers";
import { lg } from "@/theme/legendColors";
import "./DemandCalendar.css";

/** Year view fed by the demand API: seasons from `period/season-by-date`, and the opened
 *  day's 96 blocks fetched on demand (`day` holds the latest one, `loadDay` requests it). */
export type YearApi = {
  seasons: Season[] | null;
  day: { date: string; dem: number[] } | null;
  loadDay: (date: string) => void;
  /** The 12-month window shown (YYYY-MM-DD); every month in it gets a grid row, data or not. */
  range: { from: string; to: string };
  /** Step the window a year back (-1) or forward (+1); `canNext` is false at the latest window. */
  shift: (dir: -1 | 1) => void;
  canNext: boolean;
  /** Extra controls after the range picker (e.g. Sync DB). */
  extra?: ReactNode;
  /** Shown just left of the ◀ range ▶ picker (e.g. the year-type select). */
  before?: ReactNode;
};

/* ---------- data shapes ---------- */
type Data = {
  dates: string[];
  cats: string[];
  plants: string[];
  plantType: Record<string, string>;
  C: number[][][]; // [day][category][96]
  P: number[][][]; // [day][plantGroup][96]
  dem: number[][]; // [day][96]
  av: number[][]; // [day][96]
};
type PlantInfo = { n: string; t: string; f: string; e: number; nz: number };
type View = "cat" | "plant";
export type Mode = "dem" | "src" | "stack" | "sur" | "mheat";

const COLS = ["--dc-s1", "--dc-s2", "--dc-s3", "--dc-s4", "--dc-s5", "--dc-s6", "--dc-s7", "--dc-s8"];
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const T2C: Record<string, number> = { ISGS: 0, UPRVUNL: 1, "STATE IPP": 2, LTOA: 3, UPJVNL: 4, CPP: 5, MTOA: 6, STOA: 6, "RE/URS/Exchange": 7 };

const base = import.meta.env.BASE_URL || "/";

// Set by the Year grid when a month name is clicked; read once by the Month view on mount so the
// jump lands on that month. Kept out of the URL to avoid widening the router's search schema.
let pendingMonthJump: string | null = null;

const EMPTY_SET: Set<number> = new Set();
const DEF_SRCINFO = () => ({ name: "Total supply (DC)", fill: cssv("--dc-s1"), op: 0.9, line: cssv("--dc-text2") });

const ALL_MODES: Mode[] = ["dem", "src", "stack", "sur", "mheat"];
const MODE_LABEL: Record<Mode, string> = { dem: "Demand", src: "Plant / category", stack: "Supply stack", sur: "Surplus / deficit", mheat: "Deficit heatmap" };
// Which calendar modes belong to each Planning-horizon module (plus its default mode and page label):
// demand data → Demand, supply data → Supply Availability, surplus/deficit → Optimization. Overview keeps all.
export const CAL_SETS: Record<string, { modes: Mode[]; def: Mode; label: string }> = {
  overview: { modes: ALL_MODES, def: "stack", label: "Demand calendar" },
  demand: { modes: ["dem"], def: "dem", label: "Demand calendar" },
  supply: { modes: ["stack", "src"], def: "stack", label: "Supply calendar" },
  opt: { modes: ["sur", "mheat"], def: "sur", label: "Surplus / deficit calendar" },
  // Market Intelligence's month-ahead reuses the Supply "Total supply (DC)" series —
  // the Market/Exchange pickers (see `extraControls`) replace the plant/category select.
  mi: { modes: ["src"], def: "src", label: "Market calendar" },
};

/* ---------- derived series helpers (pure) ---------- */
const sur = (D: Data, i: number) => D.av[i].map((v, b) => v - D.dem[i][b]);

function dayStats(D: Data, i: number) {
  const dem = D.dem[i], av = D.av[i];
  let pk = 0, sb = 0, sm = Infinity;
  dem.forEach((v, b) => { if (v > dem[pk]) pk = b; const s = av[b] - v; if (s < sm) { sm = s; sb = b; } });
  return { pk, sb, sm };
}

/* ---------- the big component ---------- */
// export function DemandCalendar({ section = "month", modes = ALL_MODES, defaultMode = "stack", monthBarPortalRef, supplyFocus = false, hideKpis = false, hideSrcSelect = false, extraControls }: { section?: "month" | "year"; modes?: Mode[]; defaultMode?: Mode; monthBarPortalRef?: RefObject<HTMLElement | null>; supplyFocus?: boolean; hideKpis?: boolean; hideSrcSelect?: boolean; extraControls?: ReactNode }) {
//   const [D, setD] = useState<Data | null>(null);
//   const [PI, setPI] = useState<PlantInfo[] | null>(null);
//   const [err, setErr] = useState(false);

//   useEffect(() => {
//     let alive = true;
//     Promise.all([
//       fetch(base + "dc/data.json").then((r) => r.json()),
//       fetch(base + "dc/pidx.json").then((r) => r.json()),
//     ])
//       .then(([d, pi]) => { if (alive) { setD(d); setPI(pi); } })
//       .catch(() => alive && setErr(true));
//     return () => { alive = false; };
//   }, []);

//   if (err) return <p className="dc-note">Could not load demand-calendar data. Reload the page to try again.</p>;
//   if (!D || !PI) return <p className="dc-note">Loading demand calendar…</p>;
//   return section === "year"
//     ? <YearView D={D} PI={PI} modes={modes} defaultMode={defaultMode} supplyFocus={supplyFocus} hideKpis={hideKpis} extraControls={extraControls} />
//     : <Calendar D={D} PI={PI} modes={modes} defaultMode={defaultMode} monthBarPortalRef={monthBarPortalRef} hideKpis={hideKpis} hideSrcSelect={hideSrcSelect} extraControls={extraControls} />;
// }

export function DemandCalendar({
  section = "month",
  modes = ALL_MODES,
  defaultMode = "stack",
  monthBarPortalRef,
  supplyFocus = false,
  hideKpis = false,
  hideSrcSelect = false,
  extraControls,
  externalData,
  loading = false,
  compactMonth = false,
  yearApi,
}: {
  section?: "month" | "year";
  modes?: Mode[];
  defaultMode?: Mode;
  monthBarPortalRef?: RefObject<HTMLElement | null>;
  supplyFocus?: boolean;
  hideKpis?: boolean;
  hideSrcSelect?: boolean;
  extraControls?: ReactNode;
  externalData?: Data | null;
  loading?: boolean;
  /** Month view: month picker sits inside the card beside the legend, and a 6th-week
   *  overflow wraps back into row 1's empty leading cells. */
  compactMonth?: boolean;
  yearApi?: YearApi;
}) {
  const [D, setD] = useState<Data | null>(null);
  const [PI, setPI] = useState<PlantInfo[] | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    // 1. If externalData is explicitly provided, mount it
    if (externalData) {
      setD(externalData);
      setPI([]);
      return;
    }

    // 2. If externalData is explicitly passed as null and loading is active, hold off fetching fallback files
    if (externalData === null && loading) {
      return;
    }

    // 3. Fallback to local files only if externalData is undefined
    if (externalData === undefined) {
      let alive = true;
      Promise.all([
        fetch(base + "dc/data.json").then((r) => r.json()),
        fetch(base + "dc/pidx.json").then((r) => r.json()),
      ])
        .then(([d, pi]) => {
          if (alive) {
            setD(d);
            setPI(pi);
          }
        })
        .catch(() => alive && setErr(true));
      return () => {
        alive = false;
      };
    }
  }, [externalData, loading]);

  // Prevent rendering children while loading or while data has not arrived
  if ((loading && !(yearApi && D)) || (externalData === null && !D)) {
    return <p className="dc-note">Loading demand forecast data…</p>;
  }
  if (err) return <p className="dc-note">Could not load demand-calendar data. Reload the page to try again.</p>;
  if (!D) return <p className="dc-note">Loading demand calendar…</p>;

  return section === "year" ? (
    <YearView
      D={D}
      PI={PI ?? []}
      modes={modes}
      defaultMode={defaultMode}
      supplyFocus={supplyFocus}
      hideKpis={hideKpis}
      extraControls={extraControls}
      yearApi={yearApi}
    />
  ) : (
    <Calendar
      D={D}
      PI={PI ?? []}
      modes={modes}
      defaultMode={defaultMode}
      monthBarPortalRef={monthBarPortalRef}
      hideKpis={hideKpis}
      hideSrcSelect={hideSrcSelect}
      extraControls={extraControls}
      compactMonth={compactMonth}
    />
  );
}

function Calendar({ D, PI, modes, defaultMode, initialMonthKey, monthBarPortalRef, hideKpis = false, hideSrcSelect = false, extraControls, compactMonth = false }: { D: Data; PI: PlantInfo[]; modes: Mode[]; defaultMode: Mode; initialMonthKey?: string; monthBarPortalRef?: RefObject<HTMLElement | null>; hideKpis?: boolean; hideSrcSelect?: boolean; extraControls?: ReactNode; compactMonth?: boolean }) {
  const months = useMemo(() => [...new Set(D.dates.map((d) => d.slice(0, 7)))], [D]);

  const [m, setM] = useState(() => {
    if (initialMonthKey) { const k = months.indexOf(initialMonthKey); if (k >= 0) return k; }
    if (pendingMonthJump) { const k = months.indexOf(pendingMonthJump); pendingMonthJump = null; if (k >= 0) return k; }
    return months.length - 1;
  });
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [view, setView] = useState<View>("cat");
  const [src, setSrc] = useState("tot");
  const [demOn, setDemOn] = useState(true);
  const [offCat, setOffCat] = useState<number[]>([]);
  const [offPlant, setOffPlant] = useState<number[]>([]);
  const [openDay, setOpenDay] = useState<number | null>(null);
  const [plData, setPlData] = useState<Record<number, number[][]>>({});
  const [tip, setTip] = useState<{ x: number; y: number; html: string } | null>(null);

  // "Graph Type" — a quick, sample-data breakdown of Total supply (DC) by Category /
  // Technology / Variable cost / Plants (same split as the Long-term box-plot grid's
  // Graph Type picker), offered only where the calendar has both Supply modes.
  const isSupplyCal = modes.includes("stack") && modes.includes("src");
  const [showGraphType, setShowGraphType] = useState(false);
  const [groupBy, setGroupBy] = useState<GroupBy>("category");
  // The "Graph Type" tab is a placeholder: it shows the exact same chart as
  // Plant / category (Total supply (DC)) — the dropdown doesn't change the data.
  const graphGroups = null as ReturnType<typeof groupsFor> | null;

  // When the caller gives us a header slot (e.g. a page title's "after" area), the
  // month prev/next + select is portaled there instead of rendering in its usual
  // spot in the controls row. The ref's target only exists after the caller's own
  // first render, so this re-renders once it mounts.
  const [monthBarSlot, setMonthBarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setMonthBarSlot(monthBarPortalRef?.current ?? null); }, [monthBarPortalRef]);

  const off = useMemo(() => new Set(view === "cat" ? offCat : offPlant), [view, offCat, offPlant]);
  const toggleOff = (k: number) => {
    const setter = view === "cat" ? setOffCat : setOffPlant;
    setter((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  };

  const isSingle = mode === "dem" || mode === "src";
  const isSur = mode === "sur" || mode === "mheat";

  const mk = months[m];
  const idx = useMemo(() => D.dates.map((d, i) => (d.startsWith(mk) ? i : -1)).filter((i) => i >= 0), [D, mk]);

  const names = view === "cat" ? D.cats : D.plants.map((p) => (D.plantType[p] ? p + " (" + D.plantType[p] + ")" : p));
  const series = useCallback((i: number) => (view === "cat" ? D.C[i] : D.P[i]), [D, view]);

  /* selected-source (src mode) helpers */
  const srcInfo = useCallback(() => {
    if (src === "tot") return { name: "Total supply (DC)", fill: cssv("--dc-s1"), op: 0.9, line: cssv("--dc-text2"), plant: null as number | null };
    if (src[0] === "c") { const c = +src.slice(1); return { name: D.cats[c], fill: cssv(COLS[c]), op: 0.9, line: cssv("--dc-text2"), plant: null as number | null }; }
    const p = PI[+src.slice(1)];
    return { name: p.n + " (" + p.t + ")", fill: cssv(COLS[T2C[p.t] ?? 0]), op: 0.9, line: cssv("--dc-text2"), plant: +src.slice(1) };
  }, [src, D, PI]);
  const srcSer = useCallback((i: number): number[] | null => {
    if (src === "tot") return D.av[i];
    if (src[0] === "c") return D.C[i][+src.slice(1)];
    const a = plData[+src.slice(1)];
    return a ? a[i] : null;
  }, [src, D, plData]);

  /* load plant data when src is a plant and not cached */
  const plantKey = src[0] === "p" ? +src.slice(1) : null;
  useEffect(() => {
    if (plantKey == null || plData[plantKey]) return;
    let alive = true;
    fetch(base + "dc/" + PI[plantKey].f)
      .then((r) => r.json())
      .then((a) => alive && setPlData((prev) => ({ ...prev, [plantKey]: a })))
      .catch(() => { /* leave uncached; cell shows empty */ });
    return () => { alive = false; };
  }, [plantKey, plData, PI]);

  const srcLoading = isSingle && plantKey != null && !plData[plantKey];

  /* shared y-range across the whole month */
  const range = useMemo((): [number, number] => {
    if (isSingle) {
      let mn = 0, mx = 0;
      idx.forEach((i) => { const a = mode === "dem" ? D.dem[i] : srcSer(i); if (!a) return; mn = Math.min(mn, ...a); mx = Math.max(mx, ...a); });
      return [mn, mx || 1];
    }
    if (isSur) {
      let mn = 0, mx = 0;
      idx.forEach((i) => { const a = sur(D, i); mn = Math.min(mn, ...a); mx = Math.max(mx, ...a); });
      return [mn, mx];
    }
    let mx = 0, mn = 0;
    idx.forEach((i) => { const s = stacks(series(i), off); mx = Math.max(mx, ...s.pT, demOn ? Math.max(...D.dem[i]) : 0); mn = Math.min(mn, ...s.nT); });
    return [mn, mx];
  }, [idx, mode, isSingle, isSur, D, srcSer, series, off, demOn]);

  /* tooltip positioning (clamped to viewport) */
  const showTip = useCallback((e: { clientX: number; clientY: number }, html: string) => {
    const vw = window.innerWidth, vh = window.innerHeight, tw = 230, th = 180;
    let lx = e.clientX + 16; if (lx + tw > vw - 8) lx = e.clientX - tw - 16; if (lx < 8) lx = 8;
    const ly = Math.max(8, Math.min(e.clientY - th / 2, vh - th - 8));
    setTip({ x: lx, y: ly, html });
  }, []);
  const hideTip = useCallback(() => setTip(null), []);

  /* ----- calendar grid layout -----
   * `first` is this month's Monday-based starting column (0 = Mon .. 6 = Sun); the
   * slot array is sized to whole weeks so a 6-week month gets a 6th row instead of
   * wrapping its last day(s) back into row 1 — except with `compactMonth`, where the
   * overflow days take row 1's empty leading cells so the month stays at 5 rows. */
  const y = +mk.slice(0, 4), mo = +mk.slice(5) - 1;
  const first = (new Date(y, mo, 1).getDay() + 6) % 7, nd = new Date(y, mo + 1, 0).getDate();
  const wrapOverflow = compactMonth && first + nd > 35;
  const totalSlots = wrapOverflow ? 35 : Math.ceil((first + nd) / 7) * 7;
  const slots: (number | null)[] = new Array(totalSlots).fill(null);
  for (let d = 1; d <= nd; d++) slots[(first + d - 1) % totalSlots] = d;

  const monthLabel = MON[mo] + " " + mk.slice(0, 4);

  return (
    <div className="dc-root">
      <Controls
        months={months} m={m} setM={setM} monthLabel={monthLabel}
        mode={mode} setMode={setMode} view={view} setView={setView}
        src={src} setSrc={setSrc} D={D} PI={PI} modes={modes}
        monthBarSlot={monthBarSlot}
        isSupplyCal={isSupplyCal} showGraphType={showGraphType} setShowGraphType={setShowGraphType}
        groupBy={groupBy} setGroupBy={setGroupBy}
        hideSrcSelect={hideSrcSelect} extraControls={extraControls}
        hideMonthBar={compactMonth}
      />

      {!hideKpis && <Kpis D={D} idx={idx} mode={mode} isSingle={isSingle} srcSer={srcSer} series={series} off={off} />}

      {mode === "mheat" ? (
        <Heatmap D={D} idx={idx} mk={mk} picked={openDay} setPicked={setOpenDay} showTip={showTip} hideTip={hideTip} />
      ) : (
        <section className="dc-card">
          {compactMonth ? (
            // Demand month: just the month picker, top right (no "Demand met, MW" legend).
            <div className="flex items-start justify-end gap-3">
              <MonthBar months={months} m={m} setM={setM} />
            </div>
          ) : graphGroups ? (
            <ul className="dc-legend">
              {graphGroups.map((g) => <li key={g.name}><button aria-pressed="true" disabled><span className="dc-sw" style={{ background: g.color }} />{g.name}</button></li>)}
            </ul>
          ) : (
            <Legend
              mode={mode} isSingle={isSingle} isSur={isSur} names={names} off={off}
              toggleOff={toggleOff} demOn={demOn} setDemOn={setDemOn} srcInfo={srcInfo}
            />
          )}
          {srcLoading ? (
            <p className="dc-note">Loading plant data…</p>
          ) : (
            <div className="dc-cal-scroll">
              <div className="dc-cal">
                {DOW.map((d) => <div key={d} className="dc-dow">{d}</div>)}
                {slots.map((d, p) => {
                  if (d == null) return <div key={"e" + p} className="dc-cell empty" />;
                  const ds = `${mk}-${String(d).padStart(2, "0")}`;
                  const i = D.dates.indexOf(ds);
                  if (i < 0) return (
                    <div key={"n" + p} className="dc-cell empty">
                      <div className="top"><span className="dn">{d}</span><span className="pk">no data</span></div>
                    </div>
                  );
                  if (graphGroups) return (
                    <GraphDayCell
                      key={ds} D={D} i={i} d={d} weekend={false} groups={graphGroups} range={range}
                      picked={openDay === i} onClick={() => setOpenDay(i)} showTip={showTip} hideTip={hideTip}
                    />
                  );
                  return (
                    <DayCell
                      key={ds} D={D} i={i} d={d} wrapped={false} weekend={false} monIdx={mo}
                      mode={mode} view={view} off={off} demOn={demOn}
                      srcSer={srcSer} srcInfo={srcInfo} series={series} names={names}
                      range={range} picked={openDay === i} onClick={() => setOpenDay(i)}
                      showTip={showTip} hideTip={hideTip}
                    />
                  );
                })}
              </div>
            </div>
          )}
          <p className="dc-note">
            {isSingle ? "Pk = highest block of the day · chip = day energy (MU)" : "Chip = tightest block (blue surplus, red deficit)"}
            {" · hover a day for block values · click a day to open it full size."}
          </p>
        </section>
      )}

      {openDay != null && graphGroups && (
        <GraphDayModal
          D={D} i={openDay} groups={graphGroups}
          onClose={() => setOpenDay(null)} setDay={setOpenDay}
          showTip={showTip} hideTip={hideTip}
        />
      )}
      {openDay != null && !graphGroups && (
        <DayModal
          D={D} i={openDay} mode={mode} view={view} off={off} demOn={demOn}
          srcSer={srcSer} srcInfo={srcInfo} series={series} names={names}
          onClose={() => setOpenDay(null)} setDay={setOpenDay}
          showTip={showTip} hideTip={hideTip}
        />
      )}

      {tip && (
        <div className="dc-tip" style={{ left: tip.x, top: tip.y }} dangerouslySetInnerHTML={{ __html: tip.html }} />
      )}
    </div>
  );
}

/* ---------- month prev/next + select ---------- */
function MonthBar({ months, m, setM }: { months: string[]; m: number; setM: (n: number) => void }) {
  return (
    <div className="dc-monthbar">
      <button aria-label="Previous month" disabled={m === 0} onClick={() => setM(Math.max(0, m - 1))}>◀</button>
      <select aria-label="Month" value={m} onChange={(e) => setM(+e.target.value)}>
        {months.map((mm, k) => <option key={mm} value={k}>{MON[+mm.slice(5) - 1] + " " + mm.slice(0, 4)}</option>)}
      </select>
      <button aria-label="Next month" disabled={m === months.length - 1} onClick={() => setM(Math.min(months.length - 1, m + 1))}>▶</button>
    </div>
  );
}

/* ---------- controls ---------- */
function Controls({ months, m, setM, monthLabel, mode, setMode, view, setView, src, setSrc, D, PI, modes, monthBarSlot, isSupplyCal, showGraphType, setShowGraphType, groupBy, setGroupBy, hideSrcSelect = false, extraControls, hideMonthBar = false }: {
  months: string[]; m: number; setM: (n: number) => void; monthLabel: string;
  mode: Mode; setMode: (x: Mode) => void; view: View; setView: (v: View) => void;
  src: string; setSrc: (s: string) => void; D: Data; PI: PlantInfo[]; modes: Mode[];
  monthBarSlot: HTMLElement | null;
  isSupplyCal: boolean; showGraphType: boolean; setShowGraphType: (b: boolean) => void;
  groupBy: GroupBy; setGroupBy: (g: GroupBy) => void;
  hideSrcSelect?: boolean; extraControls?: ReactNode; hideMonthBar?: boolean;
}) {
  const srcOptions = useMemo(() => {
    const types = [...new Set(PI.map((p) => p.t))];
    return { cats: D.cats, types: types.map((t) => ({ t, plants: PI.map((p, k) => ({ ...p, k })).filter((p) => p.t === t && p.nz > 0) })).filter((g) => g.plants.length) };
  }, [D, PI]);

  const monthBar = hideMonthBar ? null : <MonthBar months={months} m={m} setM={setM} />;
  // With the month picker in the card, a single-mode calendar has nothing left for this
  // row (its month label would just repeat the picker), so the row is dropped.
  if (hideMonthBar && !extraControls && modes.length <= 1) return null;

  const restControls = (
    <>
      {extraControls}

      {modes.length > 1 && (
        <div className="dc-seg" role="group" aria-label="Chart type">
          {modes.map((id) => (
            <button key={id} aria-pressed={!showGraphType && mode === id} onClick={() => { setShowGraphType(false); setMode(id); }}>{MODE_LABEL[id]}</button>
          ))}
          {isSupplyCal && (
            <button aria-pressed={showGraphType} onClick={() => { setShowGraphType(true); setMode("src"); setSrc("tot"); }}>Graph Type</button>
          )}
        </div>
      )}

      {showGraphType && <GraphTypeSelect value={groupBy} onChange={setGroupBy} className="dc-srcsel" showLabel={false} />}

      {!showGraphType && !hideSrcSelect && mode === "src" && (
        <select className="dc-srcsel" aria-label="Plant or category" value={src} onChange={(e) => setSrc(e.target.value)}>
          <option value="tot">Total supply (DC)</option>
          <optgroup label="Categories">
            {srcOptions.cats.map((c, k) => <option key={c} value={"c" + k}>{c}</option>)}
          </optgroup>
          {srcOptions.types.map((g) => (
            <optgroup key={g.t} label={g.t + " plants"}>
              {g.plants.map((p) => <option key={p.k} value={"p" + p.k}>{p.n}</option>)}
            </optgroup>
          ))}
        </select>
      )}

      {!showGraphType && mode === "stack" && (
        <div className="dc-seg" role="group" aria-label="Stack by">
          <button aria-pressed={view === "cat"} onClick={() => setView("cat")}>By source</button>
          <button aria-pressed={view === "plant"} onClick={() => setView("plant")}>Top plants</button>
        </div>
      )}

      <span className="dc-note" style={{ margin: 0 }}>{monthLabel}</span>
    </>
  );

  // Given a header slot, the whole controls row renders there instead of in its usual
  // spot below the title — one row instead of two, so more chart rows fit on screen
  // (see `monthBarPortalRef` on <DemandCalendar>). The mode/view toggles stay leftmost,
  // flush with the day grid below; the month bar sits at the opposite end.
  if (monthBarSlot) {
    return createPortal(<div className="dc-controls">{restControls}<div className="ml-auto">{monthBar}</div></div>, monthBarSlot);
  }

  return (
    <div className="dc-controls">
      {monthBar}
      {restControls}
    </div>
  );
}

/* ---------- KPIs ---------- */
function Kpis({ D, idx, mode, isSingle, srcSer, series, off }: {
  D: Data; idx: number[]; mode: Mode; isSingle: boolean;
  srcSer: (i: number) => number[] | null; series: (i: number) => number[][]; off: Set<number>;
}) {
  const items = useMemo((): [string, string, string, string][] => {
    const dl = (i: number) => { const d = D.dates[i]; return +d.slice(8) + " " + MON[+d.slice(5, 7) - 1].slice(0, 3); };
    if (isSingle) {
      let pk = { v: -1e9, i: 0, b: 0 }, mn = { v: 1e9, i: 0, b: 0 }, mu = 0;
      idx.forEach((i) => {
        const a = mode === "dem" ? D.dem[i] : srcSer(i); if (!a) return;
        a.forEach((v, b) => { if (v > pk.v) pk = { v, i, b }; if (v < mn.v) mn = { v, i, b }; });
        mu += a.reduce((x, c) => x + c, 0) * 0.00025;
      });
      const d2 = (o: { i: number; b: number }) => dl(o.i) + " · B" + (o.b + 1) + " · " + bt(o.b);
      return [
        ["Month peak", fmt(pk.v) + " MW", d2(pk), ""],
        ["Month minimum", fmt(mn.v) + " MW", d2(mn), ""],
        ["Average", fmt((mu * 1000) / (idx.length * 24)) + " MW", "all blocks", ""],
        ["Energy", mu.toFixed(1) + " MU", idx.length + " days", ""],
      ];
    }
    // stack / sur
    let pk = { v: 0, i: 0, b: 0 }, sm = { v: Infinity, i: 0, b: 0 }, def = 0, mu = 0, muA = 0;
    idx.forEach((i) => {
      const s = dayStats(D, i), d = D.dem[i];
      if (d[s.pk] > pk.v) pk = { v: d[s.pk], i, b: s.pk };
      if (s.sm < sm.v) sm = { v: s.sm, i, b: s.sb };
      def += D.dem[i].filter((v, b) => D.av[i][b] < v).length;
      mu += d.reduce((a, c) => a + c, 0) * 0.00025;
      muA += D.av[i].reduce((a, c) => a + c, 0) * 0.00025;
    });
    return [
      ["Month peak demand", fmt(pk.v) + " MW", dl(pk.i) + " · " + bt(pk.b), ""],
      ["Tightest block in month", (sm.v >= 0 ? "+" : "") + fmt(sm.v) + " MW", dl(sm.i) + " · " + bt(sm.b), sm.v < 0 ? "neg" : "pos"],
      ["Deficit blocks", def + " of " + idx.length * 96, (def * 0.25).toFixed(1) + " hours short", def ? "neg" : "pos"],
      ["Energy (demand / DC)", mu.toFixed(0) + " / " + muA.toFixed(0) + " MU", idx.length + " days", ""],
    ];
  }, [D, idx, mode, isSingle, srcSer]);
  // `series`/`off` are part of the stack signature but the stack KPIs read raw demand/av.
  void series; void off;

  return (
    <KpiStrip items={items} />
  );
}

/* ---------- legend ---------- */
function Legend({ mode, isSingle, isSur, names, off, toggleOff, demOn, setDemOn, srcInfo }: {
  mode: Mode; isSingle: boolean; isSur: boolean; names: string[]; off: Set<number>;
  toggleOff: (k: number) => void; demOn: boolean; setDemOn: (b: boolean) => void;
  srcInfo: () => { name: string; fill: string };
}) {
  if (isSingle) {
    const inf = srcInfo();
    const label = mode === "dem" ? "Demand met, MW" : inf.name + ", MW";
    const fill = mode === "dem" ? lg("demandMet") : inf.fill;
    return <ul className="dc-legend"><li><button aria-pressed="true" disabled><span className="dc-sw" style={{ background: fill }} />{label}</button></li></ul>;
  }
  if (isSur) {
    return (
      <ul className="dc-legend">
        <li><button aria-pressed="true" disabled><span className="dc-sw" style={{ background: cssv("--dc-sur"), opacity: 0.6 }} />Surplus (supply &gt; demand)</button></li>
        <li><button aria-pressed="true" disabled><span className="dc-sw" style={{ background: cssv("--dc-def"), opacity: 0.7 }} />Deficit (demand &gt; supply)</button></li>
      </ul>
    );
  }
  return (
    <ul className="dc-legend">
      {names.map((n, k) => (
        <li key={k}><button aria-pressed={!off.has(k)} onClick={() => toggleOff(k)}><span className="dc-sw" style={{ background: cssv(COLS[k]) }} />{n}</button></li>
      ))}
      <li><button aria-pressed={demOn} onClick={() => setDemOn(!demOn)}><span className="dc-sw line" />Demand met</button></li>
    </ul>
  );
}

/** Per-block tooltip for a Graph Type cell — same `.r` / `.sw` / `<hr>` markup as
 *  the normal day-cell tooltip, listing each group's share of that block's Total
 *  supply (DC) instead of the real source categories. */
function graphTipHtml(D: Data, i: number, b: number, groups: Group[]): string {
  const d = D.dates[i];
  const head = `<h4>${+d.slice(8)} ${MON[+d.slice(5, 7) - 1].slice(0, 3)} · Block ${b + 1} · ${bt(b)}–${bt(b + 1)}</h4>`;
  const av = D.av[i][b];
  let h = head;
  for (let k = groups.length - 1; k >= 0; k--) {
    const gr = groups[k];
    h += `<div class="r"><span><i class="sw" style="background:${gr.color}"></i>${gr.name}</span><b>${fmt(av * gr.share)}</b></div>`;
  }
  return h + "<hr>" + tail(av, D.dem[i][b]);
}

/* ---------- Graph Type day cell: Total supply (DC) split by Category / Technology /
 *  Variable cost / Plants — a quick, sample-data breakdown (see breakdown.ts). */
function GraphDayCell({ D, i, d, weekend, groups, range, picked, onClick, showTip, hideTip }: {
  D: Data; i: number; d: number; weekend: boolean; groups: Group[]; range: [number, number];
  picked: boolean; onClick: () => void;
  showTip: (e: { clientX: number; clientY: number }, html: string) => void; hideTip: () => void;
}) {
  const [hoverB, setHoverB] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 140, H = 54, mg = { l: 1, r: 1, t: 2, b: 1 };
  const [ymin, ymax] = range;
  const x = (b: number) => mg.l + (b * (W - mg.l - mg.r)) / 95;
  const y = (v: number) => mg.t + ((ymax - v) * (H - mg.t - mg.b)) / (ymax - ymin || 1);
  const g: Geom = { x, y };

  const split = splitByGroup(D.av[i], groups);
  const cum = new Array(96).fill(0);
  const bands = split.map((arr) => {
    const lo = cum.slice();
    for (let b = 0; b < 96; b++) cum[b] += arr[b];
    return { lo, hi: cum.slice() };
  });

  const s = dayStats(D, i), dem = D.dem[i];

  const blockFromEvent = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    return Math.max(0, Math.min(95, Math.round(frac * 95)));
  };
  const onMove = (e: React.PointerEvent) => {
    const b = blockFromEvent(e);
    setHoverB(b);
    showTip(e, graphTipHtml(D, i, b, groups));
  };
  const onLeave = () => { setHoverB(null); hideTip(); };

  return (
    <button
      className={"dc-cell" + (weekend ? " dc-weekend" : "")} aria-pressed={picked} onClick={onClick}
      aria-label={`${d}: peak demand ${fmt(dem[s.pk])} MW`}
    >
      <div className="top">
        <span className="dn">{d}</span>
        <span className="pk">Pk {fmt(dem[s.pk])}</span>
        <span className={"dc-chip" + (s.sm < 0 ? " neg" : "")}>{(s.sm >= 0 ? "+" : "") + fmt(s.sm)}</span>
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} onPointerMove={onMove} onPointerLeave={onLeave} role="img" aria-hidden>
        {bands.map((b, k) => <path key={k} d={areaPath(b.lo, b.hi, g)} fill={groups[k].color} />)}
        {hoverB != null && (
          <>
            <line x1={x(hoverB)} x2={x(hoverB)} y1={mg.t} y2={H - mg.b} stroke={cssv("--dc-text2")} strokeWidth={1} strokeDasharray="3 3" />
          </>
        )}
      </svg>
    </button>
  );
}

/* ---------- click-to-expand modal for a Graph Type day (quick variant of DayModal) ---------- */
function GraphDayModal({ D, i, groups, onClose, setDay, showTip, hideTip }: {
  D: Data; i: number; groups: Group[];
  onClose: () => void; setDay: (i: number) => void;
  showTip: (e: { clientX: number; clientY: number }, html: string) => void; hideTip: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && i > 0) setDay(i - 1);
      else if (e.key === "ArrowRight" && i < D.dates.length - 1) setDay(i + 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [i, D, onClose, setDay]);

  const d = D.dates[i];
  const title = `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
  const s = dayStats(D, i), dem = D.dem[i], av = D.av[i];
  const avPk = av.reduce((mm, v, b) => (v > av[mm] ? b : mm), 0);
  const mu = (a: number[]) => a.reduce((x, y) => x + y, 0) * 0.00025;
  const kpis: [string, string, string, string][] = [
    ["Peak demand met", fmt(dem[s.pk]) + " MW", "Block " + (s.pk + 1) + " · " + bt(s.pk), ""],
    ["Peak supply (DC)", fmt(av[avPk]) + " MW", "Block " + (avPk + 1) + " · " + bt(avPk), ""],
    ["Tightest block", (s.sm >= 0 ? "+" : "") + fmt(s.sm) + " MW", "Block " + (s.sb + 1) + " · " + bt(s.sb), s.sm < 0 ? "neg" : "pos"],
    ["Energy (demand / DC)", mu(dem).toFixed(1) + " / " + mu(av).toFixed(1) + " MU", "Day total", ""],
  ];

  return (
    <div className="dc-ov" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dc-modal" role="dialog" aria-modal="true" aria-label={"Supply detail for " + title}>
        <div className="dc-mhead">
          <div className="dc-monthbar">
            <button aria-label="Previous day" disabled={i === 0} onClick={() => setDay(i - 1)}>◀</button>
            <h3 style={{ minWidth: "14ch" }}>{title}</h3>
            <button aria-label="Next day" disabled={i === D.dates.length - 1} onClick={() => setDay(i + 1)}>▶</button>
          </div>
          <button onClick={onClose}>Close</button>
        </div>

        <KpiStrip items={kpis} />

        <ul className="dc-legend">
          {groups.map((gr) => <li key={gr.name}><button aria-pressed="true" disabled><span className="dc-sw" style={{ background: gr.color }} />{gr.name}</button></li>)}
        </ul>

        <div className="dc-note" style={{ margin: "2px 0 0" }}>Total supply (DC) by group · stacked, MW</div>
        <BigGraphDayChart D={D} i={i} groups={groups} showTip={showTip} hideTip={hideTip} />
        <p className="dc-note">Hover for block values · ← → step days · Esc closes.</p>
      </div>
    </div>
  );
}

function BigGraphDayChart({ D, i, groups, showTip, hideTip }: {
  D: Data; i: number; groups: Group[];
  showTip: (e: { clientX: number; clientY: number }, html: string) => void; hideTip: () => void;
}) {
  const [hoverB, setHoverB] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 960, H = 420, mg = { l: 56, r: 16, t: 20, b: 30 };

  const av = D.av[i];
  const split = splitByGroup(av, groups);
  const hi = (Math.max(...av) || 1) * 1.08;
  const step = niceStep(hi, 5);
  const ymax = Math.ceil(hi / step) * step, ymin = 0;
  const x = (b: number) => mg.l + (b * (W - mg.l - mg.r)) / 95;
  const yFn = (v: number) => mg.t + ((ymax - v) * (H - mg.t - mg.b)) / (ymax - ymin || 1);
  const g: Geom = { x, y: yFn };

  const cum = new Array(96).fill(0);
  const bands = split.map((arr) => {
    const lo = cum.slice();
    for (let b = 0; b < 96; b++) cum[b] += arr[b];
    return { lo, hi: cum.slice() };
  });

  const gridEls: React.ReactNode[] = [];
  for (let v = ymin; v <= ymax + 1e-6; v += step) {
    gridEls.push(<line key={"g" + v} x1={mg.l} x2={W - mg.r} y1={yFn(v)} y2={yFn(v)} stroke={v === 0 ? cssv("--dc-muted") : cssv("--dc-grid")} />);
    gridEls.push(<text key={"t" + v} x={mg.l - 8} y={yFn(v) + 4} textAnchor="end" className="num" fontSize={11} fill={cssv("--dc-muted")}>{v === 0 ? "0" : (v / 1000).toLocaleString("en-IN") + "k"}</text>);
  }
  const xticks: React.ReactNode[] = [];
  for (let b = 0; b < 96; b += 8) xticks.push(<text key={"x" + b} x={x(b)} y={H - 8} textAnchor={b === 0 ? "start" : "middle"} className="num" fontSize={11} fill={cssv("--dc-muted")}>{bt(b)}</text>);
  xticks.push(<text key="xend" x={x(95)} y={H - 8} textAnchor="end" className="num" fontSize={11} fill={cssv("--dc-muted")}>23:45</text>);

  const blockFromEvent = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    const xvb = frac * W;
    return Math.max(0, Math.min(95, Math.round(((xvb - mg.l) / (W - mg.l - mg.r)) * 95)));
  };
  const onMove = (e: React.PointerEvent) => { const b = blockFromEvent(e); setHoverB(b); showTip(e, graphTipHtml(D, i, b, groups)); };
  const onLeave = () => { setHoverB(null); hideTip(); };

  return (
    <div className="dc-bigwrap">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="dc-big" onPointerMove={onMove} onPointerLeave={onLeave} role="img" aria-label="Day detail chart">
        <g>{gridEls}</g>
        <g>{xticks}</g>
        {bands.map((b, k) => <path key={k} d={areaPath(b.lo, b.hi, g)} fill={groups[k].color} stroke={cssv("--dc-surface")} strokeWidth={1} strokeLinejoin="round" />)}
        {hoverB != null && (
          <line x1={x(hoverB)} x2={x(hoverB)} y1={mg.t} y2={H - mg.b} stroke={cssv("--dc-text2")} strokeWidth={1} strokeDasharray="3 3" />
        )}
      </svg>
    </div>
  );
}

/* ---------- a single day cell (local hover state → cheap re-render) ---------- */
function DayCell({ D, i, d, wrapped, weekend, monIdx, mode, view, off, demOn, srcSer, srcInfo, series, names, range, picked, onClick, showTip, hideTip }: {
  D: Data; i: number; d: number; wrapped: boolean; weekend?: boolean; monIdx: number;
  mode: Mode; view: View; off: Set<number>; demOn: boolean;
  srcSer: (i: number) => number[] | null; srcInfo: () => { name: string; fill: string; op: number; line: string };
  series: (i: number) => number[][]; names: string[]; range: [number, number];
  picked: boolean; onClick: () => void;
  showTip: (e: { clientX: number; clientY: number }, html: string) => void; hideTip: () => void;
}) {
  const [hoverB, setHoverB] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 140, H = 54, mg = { l: 1, r: 1, t: 2, b: 1 };

  const isSingle = mode === "dem" || mode === "src";
  const isSur = mode === "sur";

  // y-scale
  let [ymin, ymax] = range;
  const step = niceStep(ymax - ymin || 1, 3);
  ymax = Math.ceil(ymax / step) * step; ymin = Math.floor(ymin / step) * step;
  const x = (b: number) => mg.l + (b * (W - mg.l - mg.r)) / 95;
  const yFn = (v: number) => mg.t + ((ymax - v) * (H - mg.t - mg.b)) / (ymax - ymin || 1);
  const g: Geom = { x, y: yFn };

  const dem = D.dem[i];
  const single = mode === "dem" ? dem : srcSer(i);
  const sa = sur(D, i);
  const s = dayStats(D, i);
  const ss = isSingle && single ? sStats(single) : null;

  const blockFromEvent = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const frac = (e.clientX - r.left) / r.width;
    const xvb = frac * W;
    return Math.max(0, Math.min(95, Math.round(((xvb - mg.l) / (W - mg.l - mg.r)) * 95)));
  };
  const onMove = (e: React.PointerEvent) => {
    const b = blockFromEvent(e);
    setHoverB(b);
    showTip(e, tipHtml(D, i, b, { mode, view, off, series, names, srcSer, srcInfo }));
  };
  const onLeave = () => { setHoverB(null); hideTip(); };

  /* chart body */
  const body: React.ReactNode[] = [];
  const gridEls: React.ReactNode[] = [];
  for (let v = ymin; v <= ymax + 1e-6; v += step) {
    gridEls.push(<line key={"g" + v} x1={mg.l} x2={W - mg.r} y1={yFn(v)} y2={yFn(v)} stroke={v === 0 ? cssv("--dc-muted") : cssv("--dc-grid")} strokeWidth={v === 0 ? 0.6 : 1} />);
  }

  if (isSingle && single) {
    const inf = mode === "dem" ? { fill: lg("demandMet"), op: 0.28, line: lg("supplyDemand") } : srcInfo();
    body.push(<path key="ar" d={fillToZero(single, g)} fill={inf.fill} fillOpacity={inf.op} />);
    body.push(<path key="ln" d={linePath(single, g)} fill="none" stroke={inf.line} strokeWidth={1.2} strokeLinejoin="round" />);
  } else if (isSur) {
    const y0 = yFn(0);
    body.push(<clipPath key="ca" id={`dc-a-${i}`}><rect x={0} y={0} width={W} height={Math.max(0, y0)} /></clipPath>);
    body.push(<clipPath key="cb" id={`dc-b-${i}`}><rect x={0} y={y0} width={W} height={Math.max(0, H - y0)} /></clipPath>);
    const ar = fillToZero(sa, g);
    body.push(<path key="arA" d={ar} fill={cssv("--dc-sur")} fillOpacity={0.35} clipPath={`url(#dc-a-${i})`} />);
    body.push(<path key="arB" d={ar} fill={cssv("--dc-def")} fillOpacity={0.45} clipPath={`url(#dc-b-${i})`} />);
    body.push(<path key="lnA" d={linePath(sa, g)} fill="none" stroke={cssv("--dc-surhi")} strokeWidth={1.2} clipPath={`url(#dc-a-${i})`} strokeLinejoin="round" />);
    body.push(<path key="lnB" d={linePath(sa, g)} fill="none" stroke={cssv("--dc-defhi")} strokeWidth={1.2} clipPath={`url(#dc-b-${i})`} strokeLinejoin="round" />);
    body.push(<line key="z" x1={mg.l} x2={W - mg.r} y1={y0} y2={y0} stroke={cssv("--dc-text2")} strokeWidth={0.6} />);
  } else {
    // stack
    const st = stacks(series(i), off);
    st.L.forEach(({ k, p, n }) => [p, n].forEach((q, qi) => {
      if (q[1].every((v, b) => v === q[0][b])) return;
      body.push(<path key={"q" + k + qi} d={areaPath(q[0], q[1], g)} fill={cssv(COLS[k])} stroke={cssv("--dc-surface")} strokeWidth={0.5} strokeLinejoin="round" />);
    }));
    if (demOn) body.push(<path key="dem" d={linePath(dem, g)} fill="none" stroke={lg("supplyDemand")} strokeWidth={1.4} strokeLinejoin="round" />);
  }

  // crosshair + dot
  let dotY: number | null = null;
  if (hoverB != null) {
    if (isSingle && single) dotY = yFn(single[hoverB]);
    else if (isSur) dotY = yFn(sa[hoverB]);
    else if (demOn) dotY = yFn(dem[hoverB]);
  }

  const chip = ss
    ? <span className="dc-chip nt">{(Math.abs(ss.mu) >= 100 ? ss.mu.toFixed(0) : ss.mu.toFixed(1)) + " MU"}</span>
    : <span className={"dc-chip" + (s.sm < 0 ? " neg" : "")}>{(s.sm >= 0 ? "+" : "") + fmt(s.sm)}</span>;
  const pk = ss && single ? "Pk " + fmt(single[ss.pk]) : "Pk " + fmt(dem[s.pk]);

  return (
    <button
      className={"dc-cell" + (wrapped ? " wrapped" : "") + (weekend ? " dc-weekend" : "")} aria-pressed={picked} onClick={onClick}
      aria-label={`${d} ${MON[monIdx]}: peak demand ${fmt(dem[s.pk])} MW`}
    >
      <div className="top">
        <span className="dn">{d}{wrapped && <small>{MON[monIdx].slice(0, 3)}</small>}</span>
        <span className="pk">{pk}</span>
        {chip}
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} onPointerMove={onMove} onPointerLeave={onLeave} role="img" aria-hidden>
        <g>{gridEls}</g>
        {body}
        {hoverB != null && (
          <>
            <line x1={x(hoverB)} x2={x(hoverB)} y1={mg.t} y2={H - mg.b} stroke={cssv("--dc-text2")} strokeWidth={1} strokeDasharray="3 3" />
            {dotY != null && <circle cx={x(hoverB)} cy={dotY} r={2.5} fill={cssv("--dc-text")} stroke={cssv("--dc-surface")} strokeWidth={1.5} />}
          </>
        )}
      </svg>
    </button>
  );
}

/* ---------- tooltip html ---------- */
function tipHtml(D: Data, i: number, b: number, o: {
  mode: Mode; view: View; off: Set<number>; series: (i: number) => number[][];
  names: string[]; srcSer: (i: number) => number[] | null; srcInfo: () => { name: string; fill: string };
}) {
  const d = D.dates[i], dem = D.dem[i][b], av = D.av[i][b];
  const head = `<h4>${+d.slice(8)} ${MON[+d.slice(5, 7) - 1].slice(0, 3)} · Block ${b + 1} · ${bt(b)}–${bt(b + 1)}</h4>`;
  if (o.mode === "dem" || o.mode === "src") {
    const inf = o.mode === "dem" ? { name: "Demand met", fill: lg("demandMet") } : o.srcInfo();
    const v = o.mode === "dem" ? dem : (o.srcSer(i)?.[b] ?? 0);
    const bodyExtra = o.mode === "dem"
      ? "<hr>" + tail(av, dem)
      : `<hr><div class="r"><span>Share of total supply</span><b>${av ? ((v / av) * 100).toFixed(1) + "%" : "–"}</b></div>` +
      `<div class="r"><span>Total supply (DC)</span><b>${fmt(av)}</b></div><div class="r"><span>Demand met</span><b>${fmt(dem)}</b></div>`;
    return head + `<div class="r"><span><i class="sw" style="background:${inf.fill}"></i>${inf.name}</span><b>${fmt(v)}</b></div>` + bodyExtra;
  }
  if (o.mode === "sur") return head + tail(av, dem);
  // stack
  const S = o.series(i);
  let h = head;
  for (let k = S.length - 1; k >= 0; k--) {
    if (o.off.has(k)) continue;
    h += `<div class="r"><span><i class="sw" style="background:${cssv(COLS[k])}"></i>${o.names[k]}</span><b>${fmt(S[k][b])}</b></div>`;
  }
  return h + "<hr>" + tail(av, dem);
}

/* ---------- day-detail modal (big chart) ---------- */
function DayModal({ D, i, mode, view, off, demOn, srcSer, srcInfo, series, names, onClose, setDay, showTip, hideTip, blockAxis = false }: {
  D: Data; i: number; mode: Mode; view: View; off: Set<number>; demOn: boolean;
  /** Y-axis fitted to the day's range and X-axis as block numbers (1–96) instead of time. */
  blockAxis?: boolean;
  srcSer: (i: number) => number[] | null; srcInfo: () => { name: string; fill: string; op: number; line: string };
  series: (i: number) => number[][]; names: string[];
  onClose: () => void; setDay: (i: number) => void;
  showTip: (e: { clientX: number; clientY: number }, html: string) => void; hideTip: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && i > 0) setDay(i - 1);
      else if (e.key === "ArrowRight" && i < D.dates.length - 1) setDay(i + 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [i, D, onClose, setDay]);

  const d = D.dates[i];
  const title = `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
  const isSingle = mode === "dem" || mode === "src";
  const single = mode === "dem" ? D.dem[i] : srcSer(i);
  const label = mode === "dem" ? "Demand met · MW"
    : mode === "src" ? srcInfo().name + " · MW"
      : mode === "sur" ? "Surplus / deficit · supply − demand, MW"
        : "Supply by source" + (view === "plant" ? " (top plants)" : "") + " · stacked declared capacity, MW · line = demand met";

  const mu = (a: number[]) => a.reduce((x, y) => x + y, 0) * 0.00025;
  const kpis: [string, string, string, string][] = (() => {
    if (isSingle && single) {
      const ss = sStats(single);
      return [
        ["Peak", fmt(single[ss.pk]) + " MW", "Block " + (ss.pk + 1) + " · " + bt(ss.pk), ""],
        ["Minimum", fmt(single[ss.mn]) + " MW", "Block " + (ss.mn + 1) + " · " + bt(ss.mn), ""],
        ["Average", fmt(ss.avg) + " MW", "96 blocks", ""],
        ["Energy", ss.mu.toFixed(1) + " MU", "Day total", ""],
      ];
    }
    const s = dayStats(D, i), dem = D.dem[i], av = D.av[i];
    const avPk = av.reduce((mm, v, b) => (v > av[mm] ? b : mm), 0);
    return [
      ["Peak demand met", fmt(dem[s.pk]) + " MW", "Block " + (s.pk + 1) + " · " + bt(s.pk), ""],
      ["Peak supply (DC)", fmt(av[avPk]) + " MW", "Block " + (avPk + 1) + " · " + bt(avPk), ""],
      ["Tightest block", (s.sm >= 0 ? "+" : "") + fmt(s.sm) + " MW", "Block " + (s.sb + 1) + " · " + bt(s.sb), s.sm < 0 ? "neg" : "pos"],
      ["Energy (demand / DC)", mu(dem).toFixed(1) + " / " + mu(av).toFixed(1) + " MU", "Day total", ""],
    ];
  })();

  return (
    <div className="dc-ov" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dc-modal" role="dialog" aria-modal="true" aria-label={"Demand detail for " + title}>
        <div className="dc-mhead">
          <div className="dc-monthbar">
            <button aria-label="Previous day" disabled={i === 0} onClick={() => setDay(i - 1)}>◀</button>
            <h3 style={{ minWidth: "14ch" }}>{title}</h3>
            <button aria-label="Next day" disabled={i === D.dates.length - 1} onClick={() => setDay(i + 1)}>▶</button>
          </div>
          <button onClick={onClose}>Close</button>
        </div>

        <KpiStrip items={kpis} />

        <div className="dc-note" style={{ margin: "2px 0 0" }}>{label}</div>
        {isSingle && !single ? (
          <p className="dc-note">No data for this source on this day.</p>
        ) : (
          <BigDayChart
            D={D} i={i} mode={mode} off={off} demOn={demOn} blockAxis={blockAxis}
            single={single} srcInfo={srcInfo} series={series} names={names} view={view}
            showTip={showTip} hideTip={hideTip}
          />
        )}
        <p className="dc-note">Hover for block values · ← → step days · Esc closes.</p>
      </div>
    </div>
  );
}

function BigDayChart({ D, i, mode, off, demOn, single, srcInfo, series, names, view, showTip, hideTip, blockAxis = false }: {
  D: Data; i: number; mode: Mode; off: Set<number>; demOn: boolean; blockAxis?: boolean;
  single: number[] | null; srcInfo: () => { name: string; fill: string; op: number; line: string };
  series: (i: number) => number[][]; names: string[]; view: View;
  showTip: (e: { clientX: number; clientY: number }, html: string) => void; hideTip: () => void;
}) {
  const [hoverB, setHoverB] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 960, H = 420, mg = { l: 56, r: 16, t: 20, b: 30 };

  const isSingle = mode === "dem" || mode === "src";
  const isSur = mode === "sur";
  const dem = D.dem[i], sa = sur(D, i);
  const st = isSingle || isSur ? null : stacks(series(i), off);

  // per-day range
  let lo = 0, hi = 1;
  if (isSingle && single && blockAxis) { const mn = Math.min(...single), mx = Math.max(...single), pad = (mx - mn || 1) * 0.08; lo = mn - pad; hi = mx + pad; }
  else if (isSingle && single) { lo = Math.min(0, ...single) * (Math.min(...single) < 0 ? 1.1 : 1); hi = (Math.max(0, ...single) || 1) * 1.08; }
  else if (isSur) { lo = Math.min(0, ...sa) * 1.1; hi = Math.max(0, ...sa) * 1.1 || 1; }
  else if (st) { lo = Math.min(0, ...st.nT); hi = Math.max(...st.pT, demOn ? Math.max(...dem) : 0); }

  const step = niceStep(hi - lo || 1, 5);
  const ymax = Math.ceil(hi / step) * step, ymin = Math.floor(lo / step) * step;
  const x = (b: number) => mg.l + (b * (W - mg.l - mg.r)) / 95;
  const yFn = (v: number) => mg.t + ((ymax - v) * (H - mg.t - mg.b)) / (ymax - ymin || 1);
  const g: Geom = { x, y: yFn };

  // axes
  const gridEls: React.ReactNode[] = [];
  for (let v = ymin; v <= ymax + 1e-6; v += step) {
    gridEls.push(<line key={"g" + v} x1={mg.l} x2={W - mg.r} y1={yFn(v)} y2={yFn(v)} stroke={v === 0 ? cssv("--dc-muted") : cssv("--dc-grid")} />);
    gridEls.push(<text key={"t" + v} x={mg.l - 8} y={yFn(v) + 4} textAnchor="end" className="num" fontSize={11} fill={cssv("--dc-muted")}>{v === 0 ? "0" : (v / 1000).toLocaleString("en-IN") + "k"}</text>);
  }
  const xticks: React.ReactNode[] = [];
  for (let b = 0; b < 96; b += 8) xticks.push(<text key={"x" + b} x={x(b)} y={H - 8} textAnchor={b === 0 ? "start" : "middle"} className="num" fontSize={11} fill={cssv("--dc-muted")}>{blockAxis ? b + 1 : bt(b)}</text>);
  xticks.push(<text key="xend" x={x(95)} y={H - 8} textAnchor="end" className="num" fontSize={11} fill={cssv("--dc-muted")}>{blockAxis ? 96 : "23:45"}</text>);

  const body: React.ReactNode[] = [];
  const annot: React.ReactNode[] = [];

  if (isSingle && single) {
    const inf = mode === "dem" ? { fill: lg("demandMet"), op: 0.28, line: lg("supplyDemand") } : srcInfo();
    // With a fitted axis the area fills down to the axis floor rather than to zero.
    const area = blockAxis ? fillToZero(single, { x, y: (v: number) => yFn(v === 0 ? ymin : v) }) : fillToZero(single, g);
    body.push(<path key="ar" d={area} fill={inf.fill} fillOpacity={inf.op} />);
    body.push(<path key="ln" d={linePath(single, g)} fill="none" stroke={inf.line} strokeWidth={2} strokeLinejoin="round" />);
    const ss = sStats(single);
    ([[ss.pk, "Peak ", -10], [ss.mn, "Min ", 18]] as [number, string, number][]).forEach(([b, l, dy], q) => {
      if (q && single[b] === single[ss.pk]) return;
      annot.push(<circle key={"c" + l} cx={x(b)} cy={yFn(single[b])} r={4} fill={cssv("--dc-text")} stroke={cssv("--dc-surface")} strokeWidth={2} />);
      annot.push(<text key={"a" + l} x={x(b)} y={yFn(single[b]) + dy} textAnchor={b > 80 ? "end" : b < 10 ? "start" : "middle"} className="num" fontSize={12} fill={cssv("--dc-text")}>{l + fmt(single[b])}</text>);
    });
  } else if (isSur) {
    const y0 = yFn(0);
    body.push(<clipPath key="ca" id={`dcm-a`}><rect x={0} y={0} width={W} height={Math.max(0, y0)} /></clipPath>);
    body.push(<clipPath key="cb" id={`dcm-b`}><rect x={0} y={y0} width={W} height={Math.max(0, H - y0)} /></clipPath>);
    const ar = fillToZero(sa, g);
    body.push(<path key="arA" d={ar} fill={cssv("--dc-sur")} fillOpacity={0.35} clipPath="url(#dcm-a)" />);
    body.push(<path key="arB" d={ar} fill={cssv("--dc-def")} fillOpacity={0.45} clipPath="url(#dcm-b)" />);
    body.push(<path key="lnA" d={linePath(sa, g)} fill="none" stroke={cssv("--dc-surhi")} strokeWidth={2} clipPath="url(#dcm-a)" strokeLinejoin="round" />);
    body.push(<path key="lnB" d={linePath(sa, g)} fill="none" stroke={cssv("--dc-defhi")} strokeWidth={2} clipPath="url(#dcm-b)" strokeLinejoin="round" />);
    body.push(<line key="z" x1={mg.l} x2={W - mg.r} y1={y0} y2={y0} stroke={cssv("--dc-text2")} strokeWidth={1} />);
    let mn = 0; sa.forEach((v, b) => { if (v < sa[mn]) mn = b; });
    annot.push(<circle key="tc" cx={x(mn)} cy={yFn(sa[mn])} r={4} fill={sa[mn] < 0 ? cssv("--dc-defhi") : cssv("--dc-surhi")} stroke={cssv("--dc-surface")} strokeWidth={2} />);
    annot.push(<text key="ta" x={x(mn)} y={yFn(sa[mn]) + (sa[mn] < 0 ? 18 : -10)} textAnchor={mn > 80 ? "end" : mn < 10 ? "start" : "middle"} className="num" fontSize={12} fill={cssv("--dc-text")}>{"Tightest " + (sa[mn] >= 0 ? "+" : "") + fmt(sa[mn])}</text>);
  } else if (st) {
    st.L.forEach(({ k, p, n }) => [p, n].forEach((q, qi) => {
      if (q[1].every((v, b) => v === q[0][b])) return;
      body.push(<path key={"q" + k + qi} d={areaPath(q[0], q[1], g)} fill={cssv(COLS[k])} stroke={cssv("--dc-surface")} strokeWidth={1} strokeLinejoin="round" />);
    }));
    if (demOn) {
      body.push(<path key="demw" d={linePath(dem, g)} fill="none" stroke={cssv("--dc-surface")} strokeWidth={5} strokeLinejoin="round" />);
      body.push(<path key="dem" d={linePath(dem, g)} fill="none" stroke={lg("supplyDemand")} strokeWidth={2} strokeLinejoin="round" />);
      const pk = dem.indexOf(Math.max(...dem));
      annot.push(<circle key="pc" cx={x(pk)} cy={yFn(dem[pk])} r={4} fill={cssv("--dc-text")} stroke={cssv("--dc-surface")} strokeWidth={2} />);
      annot.push(<text key="pa" x={x(pk)} y={yFn(dem[pk]) - 10} textAnchor={pk > 80 ? "end" : pk < 10 ? "start" : "middle"} className="num" fontSize={12} fill={cssv("--dc-text")}>{"Peak " + fmt(dem[pk])}</text>);
    }
  }

  const blockFromEvent = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const xvb = ((e.clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(95, Math.round(((xvb - mg.l) / (W - mg.l - mg.r)) * 95)));
  };
  const onMove = (e: React.PointerEvent) => {
    const b = blockFromEvent(e); setHoverB(b);
    showTip(e, tipHtml(D, i, b, { mode, view, off, series, names, srcSer: () => single, srcInfo }));
  };
  const onLeave = () => { setHoverB(null); hideTip(); };

  let dotY: number | null = null;
  if (hoverB != null) {
    if (isSingle && single) dotY = yFn(single[hoverB]);
    else if (isSur) dotY = yFn(sa[hoverB]);
    else if (demOn) dotY = yFn(dem[hoverB]);
  }

  return (
    <div className="dc-bigwrap">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="dc-big" onPointerMove={onMove} onPointerLeave={onLeave} role="img" aria-label="Day detail chart">
        <g>{gridEls}</g>
        <g>{xticks}</g>
        {body}
        {annot}
        {hoverB != null && (
          <>
            <line x1={x(hoverB)} x2={x(hoverB)} y1={mg.t} y2={H - mg.b} stroke={cssv("--dc-text2")} strokeWidth={1} strokeDasharray="3 3" />
            {dotY != null && <circle cx={x(hoverB)} cy={dotY} r={4} fill={cssv("--dc-text")} stroke={cssv("--dc-surface")} strokeWidth={1.5} />}
          </>
        )}
      </svg>
    </div>
  );
}

/* ---------- year view (planning-horizon "Year ahead") ---------- */
type YData = { cat: number[][]; dem: number[]; mn: number[]; mb: number[] };

function YearView({ D, PI, modes, defaultMode, supplyFocus = false, hideKpis = false, extraControls, yearApi }: { D: Data; PI: PlantInfo[]; modes: Mode[]; defaultMode: Mode; supplyFocus?: boolean; hideKpis?: boolean; extraControls?: ReactNode; yearApi?: YearApi }) {
  const [openDay, setOpenDay] = useState<number | null>(null);

  // API mode: opening a day (or stepping to another) requests that day from the API; the
  // modal shows the fetched blocks once they arrive, the year series' copy until then.
  const loadDay = yearApi?.loadDay;
  useEffect(() => { if (loadDay && openDay != null) loadDay(D.dates[openDay]); }, [loadDay, openDay, D]);
  const apiDay = yearApi?.day;
  const modalD = useMemo((): Data => {
    if (openDay == null || !apiDay || apiDay.date !== D.dates[openDay] || apiDay.dem.length !== 96) return D;
    const dem = D.dem.slice(); dem[openDay] = apiDay.dem;
    return { ...D, dem };
  }, [D, openDay, apiDay]);

  // API mode: season bands come from the season API (date ranges), otherwise the fixed months.
  const seasonDefs = useMemo((): SeasonDef[] => {
    if (!yearApi?.seasons) return SEASONS_DEF;
    return yearApi.seasons.map((s) => ({ name: s.period_name, label: monthSpanLabel(s.from_date, s.to_date), months: seasonMonths(s.from_date, s.to_date), from: s.from_date, to: s.to_date }));
  }, [yearApi?.seasons]);
  const [openMonth, setOpenMonth] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<string | null>(null);
  const monthRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; html: string } | null>(null);

  const showTip = useCallback((e: { clientX: number; clientY: number }, html: string) => {
    const vw = window.innerWidth, vh = window.innerHeight, tw = 230, th = 200;
    let lx = e.clientX + 16; if (lx + tw > vw - 8) lx = e.clientX - tw - 16; if (lx < 8) lx = 8;
    setTip({ x: lx, y: Math.max(8, Math.min(e.clientY - th / 2, vh - th - 8)), html });
  }, []);
  const hideTip = useCallback(() => setTip(null), []);

  // API mode lists every month of the chosen window, so a window without data still gets its rows.
  const yearRange = yearApi?.range;
  const months = useMemo(() => {
    if (!yearRange) return [...new Set(D.dates.map((d) => d.slice(0, 7)))];
    const out: string[] = [];
    let y = +yearRange.from.slice(0, 4), m = +yearRange.from.slice(5, 7);
    const ek = yearRange.to.slice(0, 7);
    for (let k = 0; k < 24; k++) {
      const mk = y + "-" + String(m).padStart(2, "0");
      out.push(mk);
      if (mk === ek) break;
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }, [D, yearRange]);
  const Y = useMemo((): YData => {
    const n = D.dates.length, cat: number[][] = [], dem: number[] = [], mn: number[] = [], mb: number[] = [];
    for (let i = 0; i < n; i++) {
      cat.push(D.C[i].map((a) => a.reduce((x, y) => x + y, 0) * 0.00025));
      dem.push(D.dem[i].reduce((x, y) => x + y, 0) * 0.00025);
      const s = sur(D, i); let b = 0; s.forEach((v, k) => { if (v < s[b]) b = k; });
      mn.push(s[b]); mb.push(b);
    }
    return { cat, dem, mn, mb };
  }, [D]);

  const kpis = useMemo((): [string, string, string, string][] => {
    let dm = 0, sm = 0, pk = { v: 0, i: 0, b: 0 }, pkAv = { v: 0, i: 0, b: 0 }, mn = { v: 1e9, i: 0, b: 0 }, def = 0;
    D.dates.forEach((_, i) => {
      const d = D.dem[i], a = D.av[i];
      d.forEach((v, b) => { dm += v; sm += a[b]; if (v > pk.v) pk = { v, i, b }; if (a[b] > pkAv.v) pkAv = { v: a[b], i, b }; const x = a[b] - v; if (x < 0) def++; if (x < mn.v) mn = { v: x, i, b }; });
    });
    const dl = (o: { i: number; b: number }) => { const d = D.dates[o.i]; if (!d) return "—"; return +d.slice(8) + " " + MON[+d.slice(5, 7) - 1].slice(0, 3) + " " + d.slice(2, 4) + " · B" + (o.b + 1) + " · " + bt(o.b); };
    return [
      supplyFocus ? ["Peak availability", fmt(pkAv.v) + " MW", dl(pkAv), ""] : ["Peak demand", fmt(pk.v) + " MW", dl(pk), ""],
      ["Tightest block", (mn.v >= 0 ? "+" : "") + fmt(mn.v) + " MW", dl(mn), mn.v < 0 ? "neg" : "pos"],
      ["Deficit blocks", fmt(def), "of " + fmt(D.dates.length * 96) + " blocks", def ? "neg" : "pos"],
      supplyFocus
        ? ["Energy (DC / demand)", fmt(sm * 0.00025) + " / " + fmt(dm * 0.00025) + " MU", D.dates.length + " days", ""]
        : ["Energy (demand / DC)", fmt(dm * 0.00025) + " / " + fmt(sm * 0.00025) + " MU", D.dates.length + " days", ""],
    ];
  }, [D, supplyFocus]);

  // Open the clicked month's calendar inline, right below the deficit grid (no page change).
  const jumpToMonth = (mk: string) => {
    setOpenMonth(mk);
    requestAnimationFrame(() => monthRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const activeSeasonDef = useMemo(() => {
    return seasonDefs.find((s) => s.name === selectedSeason) || null;
  }, [selectedSeason, seasonDefs]);

  return (
    <div className="dc-root">
      {extraControls && <div className="dc-controls">{extraControls}</div>}

      {!hideKpis && (
        <KpiStrip items={kpis} />
      )}


      {/* 1. Grid plot heatmap chart BELOW */}
      <section className="dc-card">
        <div className="dc-ygh">
          <b>{yearApi ? "Average demand per date" : "Deficit blocks per date"}</b>
          <span>
            {yearApi
              ? "Daily average of the 96 blocks (MW) · click a date to open it full size · click a month to open its calendar below."
              : "15-min blocks (0–96) where demand met exceeded total supply · click a date to open it full size · click a month to open its calendar below."}
            {selectedSeason && (
              <span style={{ marginLeft: 8, color: "var(--dc-text)", fontWeight: 600 }}>
                (Filtered by {selectedSeason} — <button style={{ border: "none", background: "none", color: "var(--dc-defhi)", cursor: "pointer", textDecoration: "underline", padding: 0 }} onClick={() => setSelectedSeason(null)}>clear filter</button>)
              </span>
            )}
          </span>
          {yearApi?.before && <div style={{ marginLeft: "auto" }}>{yearApi.before}</div>}
          {yearApi && (
            <div className="dc-monthbar" style={{ marginLeft: yearApi.before ? 8 : "auto" }}>
              <button aria-label="Previous year" onClick={() => yearApi.shift(-1)}>◀</button>
              <span className="num" style={{ minWidth: "13ch", textAlign: "center", fontWeight: 600 }}>{rangeLabel(yearApi.range)}</span>
              <button aria-label="Next year" disabled={!yearApi.canNext} onClick={() => yearApi.shift(1)}>▶</button>
            </div>
          )}
          {yearApi?.extra && <div style={{ marginLeft: 8 }}>{yearApi.extra}</div>}
        </div>
        <div className="dc-cal-scroll">
          <YearGrid
            D={D}
            months={months}
            onDay={setOpenDay}
            onMonth={jumpToMonth}
            highlightMonths={activeSeasonDef?.months ?? null}
            avgMode={!!yearApi}
          />
        </div>
      </section>

      {openMonth && (
        <section className="dc-card" ref={monthRef}>
          <div className="dc-ygh">
            <b>{MON[+openMonth.slice(5) - 1]} {openMonth.slice(0, 4)} calendar</b>
            <span>opened from the deficit grid · use the controls below to change month or mode</span>
            <button style={{ marginLeft: "auto" }} onClick={() => setOpenMonth(null)}>Close ✕</button>
          </div>
          <Calendar key={openMonth} D={D} PI={PI} modes={modes} defaultMode={defaultMode} initialMonthKey={openMonth} />
        </section>
      )}

      {openDay != null && (
        <DayModal
          D={modalD} i={openDay} mode={yearApi ? "dem" : "stack"} view="cat" off={EMPTY_SET} demOn blockAxis={!!yearApi}
          srcSer={() => null} srcInfo={DEF_SRCINFO} series={(i) => modalD.C[i]} names={D.cats}
          onClose={() => setOpenDay(null)} setDay={setOpenDay} showTip={showTip} hideTip={hideTip}
        />
      )}
      {tip && <div className="dc-tip" style={{ left: tip.x, top: tip.y }} dangerouslySetInnerHTML={{ __html: tip.html }} />}

      {/* 2. Heatmap / Box Plot graph at the TOP */}
      <section className="dc-card">
        <YearCharts
          D={D}
          Y={Y}
          months={months}
          onDay={setOpenDay}
          showTip={showTip}
          hideTip={hideTip}
          selectedSeason={selectedSeason}
          onSelectSeason={(s) => setSelectedSeason((prev) => (prev === s ? null : s))}
          supplyFocus={supplyFocus}
          seasonDefs={seasonDefs}
          demandMode={!!yearApi}
        />
      </section>


    </div>
  );
}

/* ---------- Season configuration & Box-plot math ---------- */
/** "Nov 26 – Oct 27" for a year window. */
const rangeLabel = (r: { from: string; to: string }) =>
  MON[+r.from.slice(5, 7) - 1].slice(0, 3) + " " + r.from.slice(2, 4) + " – " + MON[+r.to.slice(5, 7) - 1].slice(0, 3) + " " + r.to.slice(2, 4);

/** "Nov" or "Jan – Feb" for a season's date range. */
function monthSpanLabel(from: string, to: string): string {
  const a = MON[+from.slice(5, 7) - 1].slice(0, 3), b = MON[+to.slice(5, 7) - 1].slice(0, 3);
  return a === b ? a : a + " – " + b;
}
function YearCharts({ D, months, onDay, showTip, hideTip, selectedSeason, onSelectSeason, supplyFocus = false, seasonDefs = SEASONS_DEF, demandMode = false }
  : {
    D: Data;
    Y: YData;
    months: string[];
    onDay: (i: number) => void;
    showTip: (e: { clientX: number; clientY: number }, html: string) => void;
    hideTip: () => void;
    selectedSeason?: string | null;
    onSelectSeason?: (seasonName: string) => void;
    supplyFocus?: boolean;
    seasonDefs?: SeasonDef[];
    /** Box per day from the demand blocks themselves (API mode) instead of supply − demand. */
    demandMode?: boolean;
  }) {
  const n = D.dates.length;
  const [hoverI, setHoverI] = useState<number | null>(null);
  const sdRef = useRef<SVGSVGElement>(null);

  const W = 1200, H2 = 280, m = { l: 56, r: 24, t: 38, b: 36 };
  const x = (i: number) => m.l + (i * (W - m.l - m.r)) / Math.max(1, n - 1);

  const dayBoxes = useMemo(() => {
    return D.dates.map((_, i) => calcBoxStats(demandMode ? D.dem[i] : sur(D, i)));
  }, [D, demandMode]);
  const dayAvg = useMemo(() => D.dem.map((a) => a.reduce((x, y) => x + y, 0) / (a.length || 1)), [D]);

  const [globalMin, globalMax] = useMemo(() => {
    // Demand never goes negative, so its axis hugs the data instead of starting at zero.
    let min = demandMode ? Infinity : 0, max = 0;
    dayBoxes.forEach((b) => {
      if (b.min < min) min = b.min;
      if (b.max > max) max = b.max;
    });
    return [min === Infinity ? 0 : min, max || 1];
  }, [dayBoxes, demandMode]);

  const step = niceStep(globalMax - globalMin || 1, 5);
  const ymax = Math.ceil(globalMax / step) * step;
  const ymin = Math.floor(globalMin / step) * step;
  const yFn = (v: number) => m.t + ((ymax - v) * (H2 - m.t - m.b)) / (ymax - ymin || 1);

  const seasonBands = useMemo(() => {
    if (!n) return [];
    const bands: { name: string; sub: string; startI: number; endI: number; months: number[] }[] = [];
    let curIdx = 0;

    const getSeason = (ds: string) => seasonOf(seasonDefs, ds) || { name: "Other", label: "", months: [] };

    let curSeason = getSeason(D.dates[0]);

    for (let i = 1; i < n; i++) {
      const s = getSeason(D.dates[i]);
      if (s.name !== curSeason.name) {
        bands.push({ name: curSeason.name, sub: curSeason.label, startI: curIdx, endI: i - 1, months: curSeason.months });
        curSeason = s;
        curIdx = i;
      }
    }
    bands.push({ name: curSeason.name, sub: curSeason.label, startI: curIdx, endI: n - 1, months: curSeason.months });
    return bands;
  }, [D.dates, n, seasonDefs]);

  const yGridEls: React.ReactNode[] = [];
  for (let v = ymin; v <= ymax + 1e-6; v += step) {
    const yPos = yFn(v);
    yGridEls.push(
      <line key={"g" + v} x1={m.l} x2={W - m.r} y1={yPos} y2={yPos} stroke={v === 0 ? "rgba(0,0,0,0.25)" : "rgba(0,0,0,0.06)"} strokeWidth={v === 0 ? 1 : 0.8} />
    );
    yGridEls.push(
      <text key={"t" + v} x={m.l - 8} y={yPos + 4} textAnchor="end" className="num" fontSize={11} fill={cssv("--dc-muted")}>
        {kf(v)}
      </text>
    );
  }

  const onMove = (e: React.PointerEvent) => {
    if (!sdRef.current) return;
    const r = sdRef.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - m.l) / (W - m.l - m.r)) * (n - 1));
    if (i < 0 || i >= n) {
      setHoverI(null);
      hideTip();
      return;
    }
    setHoverI(i);

    const b = dayBoxes[i];
    const d = D.dates[i];
    const tipHtml = demandMode ? `
      <h4>${+d.slice(8)} ${MON[+d.slice(5, 7) - 1].slice(0, 3)} ${d.slice(0, 4)}</h4>
      <div class="r"><span>Max</span><b>${fmt(b.max)}</b></div>
      <div class="r"><span>Average</span><b>${fmt(dayAvg[i])}</b></div>
      <div class="r"><span>Median</span><b>${fmt(b.med)}</b></div>
      <div class="r"><span>Min</span><b>${fmt(b.min)}</b></div>
    ` : `
      <h4>${+d.slice(8)} ${MON[+d.slice(5, 7) - 1].slice(0, 3)} ${d.slice(0, 4)}</h4>
      <div class="r"><span>Max Surplus</span><b class="pos">+${fmt(b.max)}</b></div>
      <div class="r"><span>Q3 (75%)</span><b>${fmt(b.q3)}</b></div>
      <div class="r"><span>Median</span><b>${fmt(b.med)}</b></div>
      <div class="r"><span>Q1 (25%)</span><b>${fmt(b.q1)}</b></div>
      <div class="r"><span>Max Deficit (Min)</span><b class="${b.min < 0 ? "neg" : "pos"}">${b.min < 0 ? "" : "+"}${fmt(b.min)}</b></div>
    `;
    showTip(e, tipHtml);
  };

  const onLeave = () => {
    setHoverI(null);
    hideTip();
  };

  const onClick = (e: React.MouseEvent) => {
    if (!sdRef.current) return;
    const r = sdRef.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - m.l) / (W - m.l - m.r)) * (n - 1));
    if (i >= 0 && i < n) onDay(i);
  };

  const colW = (W - m.l - m.r) / Math.max(1, n);
  const boxW = Math.max(3, Math.min(10, colW * 0.75));
  const capW = boxW * 0.65;

  return (
    <>
      <div className="dc-note" style={{ margin: "8px 0 4px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>
          <b style={{ color: cssv("--dc-text") }}>{supplyFocus ? "Daily Supply Distribution" : "Daily Demand Distribution"}</b> · Season wise distribution (Min, Q1, Median, Q3, Max)
        </span>
        <span style={{ fontSize: 11, color: cssv("--dc-muted") }}>
          Click a season tag above to filter months · Click a bar to view day detail
        </span>
      </div>

      <svg
        ref={sdRef}
        viewBox={`0 0 ${W} ${H2}`}
        className="dc-year-svg"
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onClick={onClick}
        role="img"
        aria-label="Box plot of daily surplus/deficit by season"
        style={{ width: "100%", height: "auto", overflow: "visible" }}
      >
        <g>{yGridEls}</g>

        {/* --- TOP X-AXIS: Seasons (Interactive Tabs) --- */}
        <g className="dc-season-axis">
          {seasonBands.map((band, k) => {
            const x1 = x(band.startI) - colW / 2;
            const x2 = x(band.endI) + colW / 2;
            const cx = (x1 + x2) / 2;
            const isSelected = selectedSeason === band.name;

            return (
              <g
                key={"sb" + k}
                style={{ cursor: "pointer" }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectSeason?.(band.name);
                }}
              >
                {/* Active Highlight Background behind the band */}
                {isSelected && (
                  <rect
                    x={x1}
                    y={m.t - 30}
                    width={x2 - x1}
                    height={H2 - m.b - (m.t - 30)}
                    fill="rgba(32, 128, 128, 0.08)"
                    stroke="rgba(32, 128, 128, 0.3)"
                    strokeWidth={1}
                  />
                )}

                <line x1={x1} x2={x1} y1={m.t - 26} y2={H2 - m.b + 6} stroke="rgba(0,0,0,0.12)" strokeDasharray="3 3" />
                <line
                  x1={x1 + 2}
                  x2={x2 - 2}
                  y1={m.t - 24}
                  y2={m.t - 24}
                  stroke={isSelected ? lg("distribution") : "rgba(0,0,0,0.2)"}
                  strokeWidth={isSelected ? 2.5 : 1}
                />

                <text
                  x={cx}
                  y={m.t - 14}
                  textAnchor="middle"
                  fontSize={10.5}
                  fontWeight={isSelected ? 700 : 600}
                  fill={isSelected ? lg("distribution") : cssv("--dc-text")}
                >
                  {band.name}
                </text>
                <text x={cx} y={m.t - 4} textAnchor="middle" fontSize={9} fill={isSelected ? lg("distribution") : cssv("--dc-muted")}>
                  {band.sub}
                </text>
              </g>
            );
          })}
          <line x1={x(n - 1) + colW / 2} x2={x(n - 1) + colW / 2} y1={m.t - 26} y2={H2 - m.b + 6} stroke="rgba(0,0,0,0.12)" strokeDasharray="3 3" />
        </g>

        {/* --- BOTTOM X-AXIS: Month & Date Markers --- */}
        <g className="dc-month-axis">
          <line x1={m.l} x2={W - m.r} y1={H2 - m.b} y2={H2 - m.b} stroke="rgba(0,0,0,0.2)" />
          {months.map((mk) => {
            const i = D.dates.indexOf(mk + "-01");
            if (i < 0) return null;
            const xi = x(i);
            const mNum = +mk.slice(5);
            return (
              <g key={"btm-" + mk}>
                <line x1={xi} x2={xi} y1={H2 - m.b} y2={H2 - m.b + 5} stroke="rgba(0,0,0,0.3)" />
                <text x={xi + 3} y={H2 - m.b + 16} textAnchor="start" className="num" fontSize={10} fill={cssv("--dc-muted")}>
                  {MON[mNum - 1].slice(0, 3)} {mk.slice(2, 4)}
                </text>
              </g>
            );
          })}
        </g>

        {/* --- BOX PLOTS --- */}
        <g className="dc-boxplots">
          {dayBoxes.map((b, i) => {
            const cx = x(i);
            const yMin = yFn(b.min);
            const yQ1 = yFn(b.q1);
            const yMed = yFn(b.med);
            const yQ3 = yFn(b.q3);
            const yMax = yFn(b.max);

            const inSelectedSeason = selectedSeason
              ? seasonOf(seasonDefs, D.dates[i])?.name === selectedSeason
              : true;

            const opacity = inSelectedSeason ? 1 : 0.2;
            const tealStroke = inSelectedSeason ? lg("distribution") : "#888";
            const tealFill = inSelectedSeason ? `color-mix(in srgb, ${lg("distribution")} 16%, transparent)` : "rgba(100, 100, 100, 0.05)";
            const medianStroke = inSelectedSeason ? lg("median") : "#aaa";

            return (
              <g key={"box-" + i} style={{ opacity }}>
                <line x1={cx} x2={cx} y1={yMax} y2={yQ3} stroke={tealStroke} strokeWidth={1} />
                <line x1={cx - capW / 2} x2={cx + capW / 2} y1={yMax} y2={yMax} stroke={tealStroke} strokeWidth={1} />

                <line x1={cx} x2={cx} y1={yMin} y2={yQ1} stroke={tealStroke} strokeWidth={1} />
                <line x1={cx - capW / 2} x2={cx + capW / 2} y1={yMin} y2={yMin} stroke={tealStroke} strokeWidth={1} />

                <rect
                  x={cx - boxW / 2}
                  y={Math.min(yQ3, yQ1)}
                  width={boxW}
                  height={Math.max(1, Math.abs(yQ1 - yQ3))}
                  fill={tealFill}
                  stroke={tealStroke}
                  strokeWidth={1}
                />

                <line x1={cx - boxW / 2} x2={cx + boxW / 2} y1={yMed} y2={yMed} stroke={medianStroke} strokeWidth={1.5} />
              </g>
            );
          })}
        </g>

        {hoverI != null && (
          <line x1={x(hoverI)} x2={x(hoverI)} y1={m.t - 20} y2={H2 - m.b} stroke={cssv("--dc-text2")} strokeWidth={1} strokeDasharray="3 3" />
        )}
      </svg>
    </>
  );
}

/* ---------- YearGrid with Season Highlighting ---------- */
// function YearGrid({
//   D,
//   months,
//   onDay,
//   onMonth,
//   highlightMonths,
// }: {
//   D: Data;
//   months: string[];
//   onDay: (i: number) => void;
//   onMonth: (mk: string) => void;
//   highlightMonths?: number[] | null;
// }) {
//   const cc = (c: number) => {
//     if (!c) return undefined;
//     const t = Math.min(1, Math.sqrt(c / 64));
//     return {
//       background: `color-mix(in srgb, var(--dc-defhi) ${(t * 100).toFixed(1)}%, var(--dc-mid))`,
//       color: t > 0.55 ? "#fff" : cssv("--dc-text"),
//     };
//   };

//   return (
//     <table className="dc-yg">
//       <colgroup>
//         <col className="mc" />
//         {Array.from({ length: 31 }, (_, k) => <col key={k} />)}
//         <col className="tc" />
//       </colgroup>
//       <thead>
//         <tr>
//           <th />
//           <>{Array.from({ length: 31 }, (_, k) => <th key={k}>{k + 1}</th>)}</>
//           <th style={{ textAlign: "right", paddingRight: 4 }}>Total</th>
//         </tr>
//       </thead>
//       <tbody>
//         {months.map((mk) => {
//           const y = +mk.slice(0, 4), mo = +mk.slice(5) - 1, nd = new Date(y, mo + 1, 0).getDate();
//           const monthNum = mo + 1;
//           const isHighlighted = highlightMonths ? highlightMonths.includes(monthNum) : true;
//           const rowStyle: React.CSSProperties = {
//             opacity: isHighlighted ? 1 : 0.28,
//             transition: "opacity 0.2s ease, background 0.2s ease",
//             ...(highlightMonths && isHighlighted
//               ? { background: "rgba(32, 128, 128, 0.08)", outline: "1px solid rgba(32, 128, 128, 0.25)" }
//               : {}),
//           };

//           let tot = 0;
//           const cells: React.ReactNode[] = [];
//           for (let d = 1; d <= 31; d++) {
//             if (d > nd) { cells.push(<td key={d} className="na" />); continue; }
//             const ds = `${mk}-${String(d).padStart(2, "0")}`, i = D.dates.indexOf(ds);
//             if (i < 0) { cells.push(<td key={d} className="na" />); continue; }
//             const c = sur(D, i).filter((v) => v < 0).length; tot += c;
//             cells.push(
//               <td
//                 key={d}
//                 className="d"
//                 style={cc(c)}
//                 title={`${d} ${MON[mo]} ${y}: ${c} deficit blocks (${c / 4} h)`}
//                 onClick={() => onDay(i)}
//               >
//                 {c || ""}
//               </td>
//             );
//           }

//           return (
//             <tr key={mk} style={rowStyle}>
//               <th
//                 scope="row"
//                 onClick={() => onMonth(mk)}
//                 title={`Open ${MON[mo]} ${y} calendar`}
//                 style={highlightMonths && isHighlighted ? { color: "#208080", fontWeight: 700 } : undefined}
//               >
//                 {MON[mo].slice(0, 3)} {mk.slice(2, 4)}
//               </th>
//               {cells}
//               <td className="tot">{tot}</td>
//             </tr>
//           );
//         })}
//       </tbody>
//     </table>
//   );
// }

/* ---------- YearGrid with Season Highlighting & Colored Totals ---------- */
function YearGrid({
  D,
  months,
  onDay,
  onMonth,
  highlightMonths,
  avgMode = false,
}: {
  D: Data;
  months: string[];
  onDay: (i: number) => void;
  onMonth: (mk: string) => void;
  highlightMonths?: number[] | null;
  /** Each cell shows the day's average demand (MW) and Total the month's average, instead
   *  of deficit-block counts. */
  avgMode?: boolean;
}) {
  // Average-demand mode: per-day mean of the 96 blocks, shaded across the year's range with
  // the same red scale as the deficit counts.
  const dayAvg = useMemo(() => D.dem.map((a) => a.reduce((x, y) => x + y, 0) / (a.length || 1)), [D]);
  const [avgLo, avgHi] = useMemo(() => [Math.min(...dayAvg), Math.max(...dayAvg)], [dayAvg]);
  const ac = (v: number) => {
    const t = Math.min(1, Math.sqrt(avgHi > avgLo ? (v - avgLo) / (avgHi - avgLo) : 0));
    return {
      background: `color-mix(in srgb, var(--dc-defhi) ${(t * 100).toFixed(1)}%, var(--dc-mid))`,
      color: t > 0.55 ? "#fff" : cssv("--dc-text"),
    };
  };
  // Day-level cell color (scaled up to ~64 blocks/day)
  const cc = (c: number) => {
    if (!c) return undefined;
    const t = Math.min(1, Math.sqrt(c / 64));
    return {
      background: `color-mix(in srgb, var(--dc-defhi) ${(t * 100).toFixed(1)}%, var(--dc-mid))`,
      color: t > 0.55 ? "#fff" : cssv("--dc-text"),
    };
  };

  // Pre-calculate month totals across all months to normalize the month-total color scale
  const monthTotals = useMemo(() => {
    return months.map((mk) => {
      const y = +mk.slice(0, 4), mo = +mk.slice(5) - 1, nd = new Date(y, mo + 1, 0).getDate();
      let tot = 0, cnt = 0;
      for (let d = 1; d <= nd; d++) {
        const ds = `${mk}-${String(d).padStart(2, "0")}`;
        const i = D.dates.indexOf(ds);
        if (i >= 0) {
          if (avgMode) { tot += dayAvg[i]; cnt++; }
          else tot += sur(D, i).filter((v) => v < 0).length;
        }
      }
      return avgMode ? (cnt ? tot / cnt : 0) : tot;
    });
  }, [D, months, avgMode, dayAvg]);

  const maxMonthTotal = useMemo(() => Math.max(1, ...monthTotals), [monthTotals]);

  // Total column color mapper (scaled dynamically to maximum monthly deficit)
  const totalCc = (tot: number) => {
    if (!tot) return undefined;
    const t = Math.min(1, Math.sqrt(tot / maxMonthTotal));
    return {
      background: `color-mix(in srgb, var(--dc-defhi) ${(t * 100).toFixed(1)}%, var(--dc-mid))`,
      color: t > 0.55 ? "#fff" : cssv("--dc-text"),
    };
  };

  return (
    <table className="dc-yg">
      <colgroup>
        <col className="mc" />
        {Array.from({ length: 31 }, (_, k) => <col key={k} />)}
        <col className="tc" />
      </colgroup>
      <thead>
        <tr>
          <th />
          <>{Array.from({ length: 31 }, (_, k) => <th key={k}>{k + 1}</th>)}</>
          <th style={{ textAlign: "right", paddingRight: 4 }}>{avgMode ? "Avg" : "Total"}</th>
        </tr>
      </thead>
      <tbody>
        {months.map((mk, mIdx) => {
          const y = +mk.slice(0, 4), mo = +mk.slice(5) - 1, nd = new Date(y, mo + 1, 0).getDate();
          const monthNum = mo + 1;
          const isHighlighted = highlightMonths ? highlightMonths.includes(monthNum) : true;
          const rowStyle: React.CSSProperties = {
            opacity: isHighlighted ? 1 : 0.28,
            transition: "opacity 0.2s ease, background 0.2s ease",
            ...(highlightMonths && isHighlighted
              ? { background: "rgba(32, 128, 128, 0.08)", outline: "1px solid rgba(32, 128, 128, 0.25)" }
              : {}),
          };

          const tot = monthTotals[mIdx];
          const cells: React.ReactNode[] = [];
          for (let d = 1; d <= 31; d++) {
            if (d > nd) { cells.push(<td key={d} className="na" />); continue; }
            const ds = `${mk}-${String(d).padStart(2, "0")}`, i = D.dates.indexOf(ds);
            if (i < 0) { cells.push(<td key={d} className="na" />); continue; }
            if (avgMode) {
              cells.push(
                <td key={d} className="d" style={ac(dayAvg[i])} title={`${d} ${MON[mo]} ${y}: average demand ${fmt(dayAvg[i])} MW`} onClick={() => onDay(i)}>
                  {fmt(dayAvg[i])}
                </td>
              );
              continue;
            }
            const c = sur(D, i).filter((v) => v < 0).length;
            cells.push(
              <td
                key={d}
                className="d"
                style={cc(c)}
                title={`${d} ${MON[mo]} ${y}: ${c} deficit blocks (${c / 4} h)`}
                onClick={() => onDay(i)}
              >
                {c || ""}
              </td>
            );
          }

          return (
            <tr key={mk} style={rowStyle}>
              <th
                scope="row"
                onClick={() => onMonth(mk)}
                title={`Open ${MON[mo]} ${y} calendar`}
                style={highlightMonths && isHighlighted ? { color: "#208080", fontWeight: 700 } : undefined}
              >
                {MON[mo].slice(0, 3)} {mk.slice(2, 4)}
              </th>
              {cells}
              {avgMode ? (
                tot ? (
                  <td className="tot" style={ac(tot)} title={`${MON[mo]} ${y}: average demand ${fmt(tot)} MW`}>
                    {fmt(tot)}
                  </td>
                ) : <td className="tot" />
              ) : (
                <td
                  className="tot"
                  style={totalCc(tot)}
                  title={`${MON[mo]} ${y}: ${tot} total deficit blocks (${(tot / 4).toFixed(1)} h)`}
                >
                  {tot}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/* ---------- heatmap ---------- */
function Heatmap({ D, idx, mk, picked, setPicked, showTip, hideTip }: {
  D: Data; idx: number[]; mk: string; picked: number | null; setPicked: (i: number) => void;
  showTip: (e: { clientX: number; clientY: number }, html: string) => void; hideTip: () => void;
}) {
  const cvRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const geomRef = useRef<{ m: { l: number; r: number; t: number; b: number }; cw: number; rh: number; rows: { i?: number; sum?: string; gap?: boolean; a?: number[] }[] } | null>(null);
  const [valuesOpen, setValuesOpen] = useState(false);
  const [, force] = useState(0);

  const line = useMemo(() => {
    let def = 0, mn = { v: 1e9, i: 0, b: 0 };
    idx.forEach((i) => sur(D, i).forEach((v, b) => { if (v < 0) def++; if (v < mn.v) mn = { v, i, b }; }));
    return `${MON[+mk.slice(5) - 1]} ${mk.slice(0, 4)}: ${def} deficit blocks, worst ${fmt(mn.v)} MW on ${+D.dates[mn.i].slice(8)} ${MON[+mk.slice(5) - 1].slice(0, 3)} in block ${mn.b + 1} (${bt(mn.b)}).`;
  }, [D, idx, mk]);

  const draw = useCallback(() => {
    const cv = cvRef.current, box = boxRef.current;
    if (!cv || !box) return;
    const cs = getComputedStyle(document.documentElement);
    const V = (n: string) => cs.getPropertyValue(n) || cvFallback(n);
    const mid = hx(V("--dc-mid")), sh = hx(V("--dc-surhi")), dh = hx(V("--dc-defhi"));
    const col = (v: number) => { const t = Math.min(1, Math.abs(v) / 4000), e = v < 0 ? dh : sh; return `rgb(${mid.map((q, k) => Math.round(q + (e[k] - q) * t)).join(",")})`; };

    const W = box.clientWidth, H = Math.max(260, Math.min(560, idx.length * 16 + 90));
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + "px";
    const c = cv.getContext("2d")!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);

    const rows: { i?: number; sum?: string; gap?: boolean; a?: number[] }[] = idx.map((i) => ({ i, a: sur(D, i) }));
    const avg: number[] = [], mn: number[] = [];
    for (let b = 0; b < 96; b++) { const v = rows.map((r) => r.a![b]); avg.push(v.reduce((x, yy) => x + yy, 0) / v.length); mn.push(Math.min(...v)); }
    rows.push({ gap: true }, { sum: "Avg", a: avg }, { sum: "Min", a: mn });

    const m = { l: 88, r: W < 700 ? 90 : 170, t: 18, b: 4 };
    const cw = (W - m.l - m.r) / 96, rh = (H - m.t - m.b) / rows.length;
    const dcText = V("--dc-text"), dcText2 = V("--dc-text2"), dcMuted = V("--dc-muted"), dcSurface = V("--dc-surface"), dcGrid = V("--dc-grid"), dcDef = V("--dc-def");
    const mono = "ui-monospace, Menlo, monospace", sans = cs.getPropertyValue("--f-sans") || "system-ui, sans-serif";

    rows.forEach((r, k) => { if (r.gap) return; const yy = m.t + k * rh; for (let b = 0; b < 96; b++) { c.fillStyle = col(r.a![b]); c.fillRect(m.l + b * cw, yy, cw + 0.6, rh - 1); } });
    const pk = rows.findIndex((r) => r.i === picked);
    if (pk >= 0) { c.strokeStyle = dcText; c.lineWidth = 2; c.strokeRect(m.l - 1, m.t + pk * rh - 1, 96 * cw + 2, rh + 1); }
    c.strokeStyle = dcSurface; c.lineWidth = 1;
    for (let b = 4; b < 96; b += 4) { c.beginPath(); c.moveTo(m.l + b * cw, m.t); c.lineTo(m.l + b * cw, H - m.b); c.stroke(); }

    c.font = "11px " + mono; c.fillStyle = dcMuted; c.textBaseline = "bottom"; c.textAlign = "center";
    const stp = W < 700 ? 16 : W > 1500 ? 4 : 8; const tk = [1]; for (let b = stp; b <= 96; b += stp) tk.push(b);
    tk.forEach((b) => c.fillText(W > 1100 ? "B" + b : String(b), m.l + (b - 0.5) * cw, m.t - 4));

    const bx = m.l + 96 * cw + 12, bw = m.r - 12 - (W < 700 ? 34 : 56);
    c.textBaseline = "middle";
    const fs = Math.max(7, Math.min(11, Math.floor(rh * 0.95)));
    const defs = rows.filter((r) => r.i != null).map((r) => r.a!.filter((v) => v < 0).length), mxd = Math.max(1, ...defs);
    const bar = (yc: number, v: number, mx: number, h: number, txt: string) => {
      c.fillStyle = dcGrid; c.fillRect(bx, yc - h / 2, bw, h);
      c.fillStyle = dcDef; const L = (bw * v) / mx;
      if (c.roundRect) { c.beginPath(); c.roundRect(bx, yc - h / 2, Math.max(v ? 2 : 0, L), h, 3); c.fill(); } else c.fillRect(bx, yc - h / 2, L, h);
      c.fillStyle = dcText2; c.textAlign = "left"; c.font = fs + "px " + mono; c.fillText(txt, bx + bw + 4, yc);
    };
    rows.forEach((r, k) => {
      const yc = m.t + (k + 0.5) * rh; if (r.gap) return;
      c.textAlign = "right";
      if (r.sum) { c.fillStyle = dcText; c.font = "600 " + fs + "px " + sans; c.fillText(r.sum === "Avg" ? "Month avg" : "Month min", m.l - 8, yc); return; }
      const d = D.dates[r.i!], dw = DOW[(new Date(d + "T00:00").getDay() + 6) % 7];
      c.fillStyle = /Sat|Sun/.test(dw) ? dcMuted : dcText2; c.font = fs + "px " + mono;
      c.fillText(rh >= 10 ? d.slice(8) + " " + dw : d.slice(8), m.l - 8, yc);
      const h = defs[k]; bar(yc, h, mxd, Math.min(10, rh - 3), h ? String(h) : "–");
    });
    c.fillStyle = dcMuted; c.textAlign = "left"; c.textBaseline = "bottom"; c.font = "11px " + sans;
    c.fillText("Deficit blocks", bx, m.t - 4);

    geomRef.current = { m, cw, rh, rows };
  }, [D, idx, picked]);

  useEffect(() => { draw(); }, [draw]);
  useEffect(() => {
    const onResize = () => { draw(); force((x) => x + 1); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [draw]);

  const hmPos = (e: { clientX: number; clientY: number }) => {
    const G = geomRef.current, cv = cvRef.current; if (!G || !cv) return null;
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, yy = e.clientY - r.top;
    const b = Math.floor((x - G.m.l) / G.cw), k = Math.floor((yy - G.m.t) / G.rh);
    return b >= 0 && b < 96 && k >= 0 && k < G.rows.length && !G.rows[k].gap ? { b, r: G.rows[k] } : null;
  };
  const onMove = (e: React.PointerEvent) => {
    const p = hmPos(e); if (!p) { hideTip(); return; }
    if (p.r.sum) {
      const v = p.r.a![p.b];
      showTip(e, `<h4>${MON[+mk.slice(5) - 1]} ${p.r.sum === "Avg" ? "average" : "minimum"} · Block ${p.b + 1} · ${bt(p.b)}–${bt(p.b + 1)}</h4><div class="r"><span>${v < 0 ? "Deficit" : "Surplus"}</span><b class="${v < 0 ? "neg" : "pos"}">${v < 0 ? "" : "+"}${fmt(v)}</b></div>`);
      return;
    }
    const i = p.r.i!, d = D.dates[i];
    showTip(e, `<h4>${+d.slice(8)} ${MON[+d.slice(5, 7) - 1].slice(0, 3)} ${d.slice(0, 4)} · Block ${p.b + 1} · ${bt(p.b)}–${bt(p.b + 1)}</h4>` + tail(D.av[i][p.b], D.dem[i][p.b]));
  };
  const onClick = (e: React.MouseEvent) => { const p = hmPos(e); if (p && p.r.i != null) setPicked(p.r.i); };

  return (
    <section className="dc-card">
      <div className="dc-hmtop">
        <span><b>Surplus / deficit by date &amp; block</b> · {line}</span>
        <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <button onClick={() => setValuesOpen(true)}>Show values table</button>
          <span className="dc-scale">Deficit −4,000<i />+4,000 Surplus</span>
        </span>
      </div>
      <div className="dc-hm" ref={boxRef}>
        <canvas ref={cvRef} role="img" aria-label="Heatmap of blockwise surplus and deficit for the month"
          onPointerMove={onMove} onPointerLeave={hideTip} onClick={onClick} />
      </div>
      <p className="dc-note">Colour saturates at ±4,000 MW · hover for values · click a date row to open it full size · bottom rows show the month average and minimum per block.</p>
      {valuesOpen && <ValuesTable D={D} idx={idx} mk={mk} onClose={() => setValuesOpen(false)} />}
    </section>
  );
}

function ValuesTable({ D, idx, mk, onClose }: { D: Data; idx: number[]; mk: string; onClose: () => void }) {
  const cs = getComputedStyle(document.documentElement);
  const V = (n: string) => cs.getPropertyValue(n) || cvFallback(n);
  const mid = hx(V("--dc-mid")), sh = hx(V("--dc-surhi")), dh = hx(V("--dc-defhi"));
  const col = (v: number) => { const t = Math.min(1, Math.abs(v) / 4000), e = v < 0 ? dh : sh; return `rgb(${mid.map((q, k) => Math.round(q + (e[k] - q) * t)).join(",")})`; };
  const ink = (v: number) => (Math.abs(v) > 2200 ? "#fff" : cs.getPropertyValue("--dc-text") || "#111");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dc-ov" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dc-modal" role="dialog" aria-modal="true">
        <div className="dc-mhead">
          <h3>{MON[+mk.slice(5) - 1]} {mk.slice(0, 4)} · blockwise surplus (+) / deficit (−), MW</h3>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="dc-vtw">
          <table className="dc-vt">
            <thead>
              <tr>
                <th>Date</th>
                {Array.from({ length: 96 }, (_, b) => <th key={b} title={bt(b) + "–" + bt(b + 1)}>B{b + 1}<br /><small>{bt(b)}</small></th>)}
                <th>Min</th><th>Deficit</th>
              </tr>
            </thead>
            <tbody>
              {idx.map((i) => {
                const a = sur(D, i), mn = Math.min(...a);
                return (
                  <tr key={i}>
                    <th>{D.dates[i].slice(8)} {DOW[(new Date(D.dates[i] + "T00:00").getDay() + 6) % 7]}</th>
                    {a.map((v, b) => <td key={b} style={{ background: col(v), color: ink(v) }}>{fmt(v)}</td>)}
                    <td style={{ background: col(mn), color: ink(mn) }}>{fmt(mn)}</td>
                    <td>{a.filter((v) => v < 0).length}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
