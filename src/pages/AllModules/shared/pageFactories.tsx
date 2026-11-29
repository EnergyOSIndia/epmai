// Factories for the templated AllModules pages (refactor Step 6).
//
// ~47 of the per-module page files were verbatim copies of three templates that
// differ only by their MOD / TF constants: a generic chart "horizon" page, the
// Reports "horizon" page, and the module "Overview" page. These factories hold
// the single copy of each template's JSX, parameterised by (mod, tf); every
// module's index.ts builds its ModulePages from them. Bespoke pages (Demand,
// MarketIntelligence, SupplyAvailability and some Optimization horizons) keep
// their own files and are wired in each module's index.ts as before.
//
// The JSX below is copied byte-for-byte from the templates it replaces
// (NetworkDayAhead, ReportsDayAhead, AnalyticsOverview), with MOD -> mod and
// TF -> tf, so the rendered output is identical.
import type { ComponentType } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, SquareArrowOutUpRight } from "lucide-react";
import { CAD, MODS, TFS, modName, tfIdx, tfName, type ModId, type TfId } from "@/data/engine";
import { G, statusText } from "@/data/model";
import { SUBS } from "@/data/insights";
import { Chart, Legend } from "@/components/chart/Chart";
import { Spark } from "@/components/chart/Spark";
import { Kpis } from "@/components/Kpis";
import { PageHead, Section } from "@/components/layout";
import { Dot, Pill } from "@/components/status";
import { ReportLibrary } from "@/components/ReportLibrary";
import { usePanels } from "@/lib/panels";
import { keepH } from "@/lib/horizon";
import { cn } from "@/lib/utils";
import { chartTitle, KeyDetails } from "./ModuleSections";
import { CELL_CARD, DetailCell, RowLabel, STICKY } from "./OverviewCells";
import type { HorizonPages, ModulePages } from "../types";

/** The generic Planning-horizon / All-modules page: a projection of G(mod, tf). */
export function makeHorizonPage(mod: ModId, tf: TfId): ComponentType {
  return function HorizonPage() {
    const { openDrill } = usePanels();
    const ti = tfIdx(tf), g = G(mod, tf);
    return (
      <>
        <PageHead
          crumb={TFS[ti].hz}
          title={<>{modName(mod)} <span className="font-normal text-muted-foreground">· {tfName(tf)}</span></>}
          after={<Pill st={g.sum.st} />}
        >
          <Link to="/modules/$moduleId/row" params={{ moduleId: mod }} search={{}}
            className="inline-flex items-center gap-1 pt-1 text-[13px] font-medium text-primary hover:underline">
            See this module across every horizon <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </PageHead>

        <div className="mt-6 space-y-6">
          {g.kpis && <Kpis items={g.kpis} />}
          <Section title={chartTitle(mod, tf)} desc={"Refresh: " + CAD[mod][ti]}>
            {g.chart ? (
              <>
                <Legend spec={g.chart} />
                <div className="mt-3">
                  <Chart spec={g.chart} height={340} onPick={(i) => openDrill(mod, tf, i)} />
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{g.sum.sub}</p>
            )}
          </Section>
        </div>
      </>
    );
  };
}

/** The Reports "horizon" page: the report library plus the module's key details. */
export function makeReportsPage(tf: TfId): ComponentType {
  const mod: ModId = "reports";
  return function ReportsPage() {
    const ti = tfIdx(tf), g = G(mod, tf);
    return (
      <>
        <PageHead
          crumb={TFS[ti].hz}
          title={<>{modName(mod)} <span className="font-normal text-muted-foreground">· {tfName(tf)}</span></>}
          after={<Pill st={g.sum.st} />}
        >
          <Link to="/modules/$moduleId/row" params={{ moduleId: mod }} search={{}}
            className="inline-flex items-center gap-1 pt-1 text-[13px] font-medium text-primary hover:underline">
            See this module across every horizon <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </PageHead>

        <div className="mt-6 space-y-6">
          <ReportLibrary tf={tf} />
          <KeyDetails mod={mod} tf={tf} />
        </div>
      </>
    );
  };
}

/** The module Overview page: the module across every horizon (headline chart and
 *  every detail metric, one column per horizon). */
export function makeOverviewPage(mod: ModId): ComponentType {
  return function Overview() {
    const M = MODS.find((m) => m.id === mod)!, subs = SUBS[mod];

    return (
      <>
        <PageHead
          crumb={<><Link to="/" search={keepH} className="hover:text-foreground hover:underline">Command centre</Link> / Complete row</>}
          title={<>{M.name} <span className="font-normal text-muted-foreground">· every horizon</span></>}
        />

        {/* headline value for every horizon, at a glance */}
        <Kpis className="mt-5" items={TFS.map((t) => {
          const s = G(mod, t.id).sum;
          return { l: t.name, v: s.big, u: s.u, s: s.sub, st: s.st === "ok" ? undefined : s.st };
        })} />

        <Section className="mt-6" title="Full row · module × every horizon">
          <div className="scroll-x -mx-4 px-4 pb-1 sm:-mx-5 sm:px-5">
            <table className="w-full min-w-[1180px] table-fixed border-separate border-spacing-0 text-[13px]">
              <colgroup>
                <col style={{ width: 200 }} />
                {TFS.map((t) => <col key={t.id} />)}
              </colgroup>

              <thead>
                <tr>
                  <th className={cn(STICKY, "z-20 rounded-tl-lg border-y border-l border-border bg-muted/50 px-3 py-2.5 text-left align-bottom")}>
                    <div className="text-[13px] font-semibold leading-tight">{M.name}</div>
                    <div className="text-[11px] font-normal leading-tight text-muted-foreground">{M.sub}</div>
                  </th>
                  {TFS.map((t, i) => (
                    <th key={t.id} className={cn("border-y border-r border-border bg-muted/50 p-1 align-bottom", i === 0 && "border-l")}>
                      <Link to="/modules/$moduleId" params={{ moduleId: mod }} search={{ m: t.id }}
                        title={"Open " + modName(mod, t.id) + " · " + tfName(t.id)}
                        className="group flex flex-col gap-0.5 rounded-md px-2 py-1.5 transition-colors hover:bg-accent">
                        <span className="flex items-center gap-1 text-[13px] font-semibold leading-tight">
                          <span className="truncate">{modName(mod, t.id)}</span>
                          <SquareArrowOutUpRight className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                        </span>
                        <span className="truncate text-[11px] font-normal text-muted-foreground">{t.hz}</span>
                      </Link>
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {/* summary row — headline chart per horizon */}
                <tr className="align-top">
                  <th scope="row" className={cn(STICKY, "border-b border-l border-border px-3 py-3 text-left align-top")}>
                    <RowLabel title="Headline" desc={M.sub} />
                  </th>
                  {TFS.map((t, i) => {
                    const g = G(mod, t.id), s = g.sum, ti = tfIdx(t.id);
                    return (
                      <td key={t.id} className={cn("border-b border-r border-border p-2 align-top", i === 0 && "border-l")}>
                        <Link to="/modules/$moduleId" params={{ moduleId: mod }} search={{ m: t.id }}
                          title={"Open " + modName(mod, t.id) + " · " + tfName(t.id)}
                          className={cn("group/cell flex h-full flex-col rounded-lg border p-2.5 text-left shadow-sm transition-colors", CELL_CARD[s.st])}>
                          <span className="flex items-center gap-1.5">
                            <Dot st={s.st} />
                            <span className="num truncate text-[15px] font-semibold">{s.big}</span>
                            <span className="text-[11px] font-normal text-muted-foreground">{s.u}</span>
                          </span>
                          {g.chart ? (
                            <span className="mt-2 block h-[92px]"><Spark spec={g.chart} height={92} /></span>
                          ) : (
                            <span className="mt-2 flex h-[92px] items-center text-[12px] leading-snug text-muted-foreground">{s.sub}</span>
                          )}
                          <span className="mt-2 flex items-center justify-between gap-1.5 border-t border-border/60 pt-2">
                            <span className="truncate text-[11px] text-muted-foreground">{chartTitle(mod, t.id) || CAD[mod][ti]}</span>
                            <Pill st={s.st} className="shrink-0">{statusText[s.st]}</Pill>
                          </span>
                        </Link>
                      </td>
                    );
                  })}
                </tr>

                {/* one row per detail metric, across every horizon */}
                {subs.map((S, ri) => (
                  <tr key={S.id} className="align-top">
                    <th scope="row" className={cn(STICKY, "border-b border-l border-border px-3 py-3 text-left align-top", ri % 2 === 0 && "bg-muted/20")}>
                      <RowLabel title={S.n} desc={S.d} />
                    </th>
                    {TFS.map((t, i) => (
                      <td key={t.id} className={cn("border-b border-r border-border p-2 align-top", i === 0 && "border-l", ri % 2 === 0 && "bg-muted/20")}>
                        <DetailCell v={S.f(t.id)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </>
    );
  };
}

/** Build a ModulePages for a module whose every horizon is the generic chart
 *  page and whose Plan and Module views are the same (Analytics / Network /
 *  Trading Strategy). */
export function makeGenericModulePages(mod: ModId): ModulePages {
  const horizons = {} as Record<TfId, HorizonPages>;
  for (const t of TFS) {
    const page = makeHorizonPage(mod, t.id);
    horizons[t.id] = { Plan: page, Module: page };
  }
  return { Overview: makeOverviewPage(mod), horizons };
}

/** Build the Reports ModulePages (every horizon is the Reports page). */
export function makeReportsModulePages(): ModulePages {
  const horizons = {} as Record<TfId, HorizonPages>;
  for (const t of TFS) {
    const page = makeReportsPage(t.id);
    horizons[t.id] = { Plan: page, Module: page };
  }
  return { Overview: makeOverviewPage("reports"), horizons };
}
