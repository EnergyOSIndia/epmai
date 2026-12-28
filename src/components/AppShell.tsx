import { useEffect } from "react";
import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { BookOpen, ChevronRight, FileText, Home, Loader2 } from "lucide-react";
import { Toaster } from "sonner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { PanelProvider } from "@/lib/panels";
import { keepH } from "@/lib/horizon";
import { pageTrail } from "@/lib/prettyUrls";
import { AnalyticsHorizonStrip } from "@/pages/DemandAnalytics/DemandAnalyticsPage";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/ThemeProvider";
import { CellTabStrip } from "./CellTabStrip";
import { DetailsNav } from "./DetailsNav";
import { HorizonNav } from "./HorizonNav";
import { HorizonStrip } from "./HorizonStrip";
import { ModuleRuler } from "./ModuleRuler";
import { ModuleNav } from "./ModuleNav";
import { SidePanel } from "./SidePanel";
import { ThemeMenu } from "./ThemeMenu";
import { UserMenu } from "./UserMenu";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { fetchMe, markBootstrapped } from "@/store/slice/authSlice";
import { getAccessToken } from "@/lib/auth";

const AUTH_PATHS = ["/login", "/verify-otp"];

const navCls = "rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";
const navActive = { className: "!bg-primary/10 !text-primary font-semibold" };

const dockCls = "grid h-10 w-10 place-items-center rounded-full border bg-card text-muted-foreground shadow-md transition-colors hover:bg-accent hover:text-foreground";
const dockActive = { className: "!border-primary !bg-primary !text-primary-foreground" };

// Mirror useModuleTf's localStorage fallback so the full-width check matches what the page renders.
const readLocalTf = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};

export function AppShell() {
  const { palette, mode } = useTheme();
  const location = useLocation();
  const { pathname } = location;
  const toastTheme = palette === "tech" ? "dark" : mode === "system" ? "system" : mode;

  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { accessToken, bootstrapped } = useAppSelector((s) => s.auth);
  const isAuthPage = AUTH_PATHS.includes(pathname);

  // First load: if a token is stored, confirm it by loading the profile; otherwise mark the auth
  // check done so the guard can run.
  useEffect(() => {
    if (bootstrapped) return;
    if (getAccessToken()) dispatch(fetchMe());
    else dispatch(markBootstrapped());
  }, [bootstrapped, dispatch]);

  // Route guard: once the auth check is done, keep unauthenticated users on the login/OTP pages.
  useEffect(() => {
    if (bootstrapped && !accessToken && !isAuthPage) navigate({ to: "/login" });
  }, [bootstrapped, accessToken, isAuthPage, navigate]);

  // Login / OTP pages render without the app chrome.
  if (isAuthPage) {
    return (
      <div className="min-h-full">
        <Outlet />
        <Toaster position="bottom-right" theme={toastTheme} richColors closeButton />
      </div>
    );
  }

  // Waiting on the first auth check, or redirecting an unauthenticated user — show nothing but a
  // spinner rather than a flash of the protected app.
  if (!bootstrapped || !accessToken) {
    return (
      <div className="grid min-h-full place-items-center text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
        <Toaster position="bottom-right" theme={toastTheme} richColors closeButton />
      </div>
    );
  }
  const isHorizon = pathname === "/horizon";
  const isModulesIndex = pathname === "/modules";
  const isOverview = pathname === "/overview";
  // The Overview page, the all-modules gallery (/modules), a single module's page (/modules/X)
  // and its complete-row view (/modules/X/row) all carry the time-horizon strip, which leads with
  // the Overview tab — scoped to the open module on the module/row pages.
  const showHorizonStrip = isOverview || isModulesIndex || pathname.startsWith("/modules/");
  // Demand Analytics (from the Home page's Demand name) carries its own horizon strip.
  const isDemandAnalytics = pathname === "/analytics/demand";
  const isCell = pathname.startsWith("/cell/");
  // The horizon / module the page path falls back to when they aren't in the URL (as the pages do).
  // (Every page now uses the whole window, so the old per-page full-width rules are gone.)
  const cellTf = isCell ? (location.search as { m?: string }).m ?? readLocalTf("epm.m") : null;
  const moduleSeg = pathname.startsWith("/modules/") && !pathname.endsWith("/row") ? pathname.split("/")[2] : null;
  const isModulePage = !!moduleSeg;
  const planTf = isModulePage
    ? (location.search as { m?: string }).m ?? readLocalTf("epm.m")
    : (location.search as { h?: string }).h ?? readLocalTf("epm.h");
  const planMod = isModulePage ? moduleSeg : (location.search as { mod?: string }).mod ?? readLocalTf("epm.mod") ?? "overview";
  // The header's page path (from the internal route; horizon / module fall back as the pages do).
  const trail = pageTrail(pathname, location.search as Record<string, unknown>, { tf: isCell ? cellTf : planTf, mod: planMod });

  return (
    <TooltipProvider delayDuration={150}>
      <PanelProvider>
        <div className="min-h-full">
          <header className="sticky z-30 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85" style={{ top: "env(safe-area-inset-top, 0px)" }}>
            {/* The top row spans the whole window in three parts: logo and name on the far left, the main menu
                in the centre, the page path with theme and profile on the far right (wraps on narrow screens). */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-2 pb-2 pt-2.5 lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              {/* EnergyOS logo straight on the header's background (the image is transparent) and the app name.
                  Dark themes: a light backing, so the navy lettering stays readable. */}
              <Link to="/" search={keepH} aria-label="EPM AI home" className="flex shrink-0 items-center gap-3 justify-self-start leading-none">
                <img src="/energyos-logo.webp" alt="EnergyOS" className="h-[42px] w-auto dark:rounded-md dark:bg-white/90 dark:px-1.5 dark:py-0.5" />
                <span className="condensed block text-xl font-bold tracking-tight">EPM AI</span>
              </Link>

              {/* The main menu as one card, like the tab strips and the page cards. */}
              <nav className="flex flex-wrap items-center gap-1 justify-self-center rounded-xl border bg-card p-1 shadow-sm" aria-label="Main">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link to="/" search={keepH} aria-label="Home" className={cn(navCls, "grid place-items-center px-2")} activeProps={navActive} activeOptions={{ exact: true, includeSearch: false }}>
                      <Home className="h-4 w-4" />
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">Home</TooltipContent>
                </Tooltip>
                <HorizonNav />
                <ModuleNav />
                <DetailsNav />
              </nav>

              <div className="flex min-w-0 flex-1 items-center justify-end gap-3 justify-self-stretch">
                {/* Where you are: e.g. Details › Day-ahead › Market Intelligence › Price forecast band. */}
                <nav aria-label="You are here" className="flex min-w-0 items-center">
                  <ol className="flex min-w-0 items-center gap-1.5 rounded-xl border bg-card px-3 py-2 text-[13px] font-medium text-foreground/75 shadow-sm">
                    {trail.map((name, i) => (
                      <li key={i} className={cn("flex min-w-0 items-center gap-1.5", i === trail.length - 1 && "font-bold text-foreground")}>
                        {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-foreground/50" aria-hidden />}
                        <span className="truncate whitespace-nowrap" aria-current={i === trail.length - 1 ? "page" : undefined}>{name}</span>
                      </li>
                    ))}
                  </ol>
                </nav>
                <div className="flex shrink-0 items-center gap-2">
                  <ThemeMenu />
                  <UserMenu />
                </div>
              </div>
            </div>

            {/* module selector, only on the all-horizons page */}
            {isHorizon && (
              <div className="px-2">
                <ModuleRuler />
              </div>
            )}

            {/* time-horizon strip, on the all-modules gallery and a single module's page */}
            {showHorizonStrip && (
              <div className="px-2">
                <HorizonStrip />
              </div>
            )}

            {/* Demand Analytics: Real-time … Long term */}
            {isDemandAnalytics && (
              <div className="px-2">
                <AnalyticsHorizonStrip />
              </div>
            )}

            {/* cell view strip (Overview + each detail metric) */}
            {isCell && (
              <div className="px-2">
                <CellTabStrip />
              </div>
            )}
          </header>

          {/* The Command centre fits the window (its grid grows to the bottom edge), so it drops the tall
              bottom padding the other pages keep. */}
          {/* Every page uses the whole window with one 8 px edge, the same as the header and the strips. */}
          <main className="px-2 pb-2 pt-2">
            <Outlet />
          </main>
        </div>

        {/* bottom-right dock: library & guide as icons with tooltips */}
        <div className="fixed bottom-4 right-4 z-40 flex flex-col gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Link to="/reports" search={keepH} aria-label="Report library" className={dockCls} activeProps={dockActive} activeOptions={{ includeSearch: false }}>
                <FileText className="h-4 w-4" />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="left">Report library</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Link to="/glossary" search={keepH} aria-label="Glossary & guide" className={dockCls} activeProps={dockActive} activeOptions={{ includeSearch: false }}>
                <BookOpen className="h-4 w-4" />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="left">Glossary &amp; guide</TooltipContent>
          </Tooltip>
        </div>

        <SidePanel />
        <Toaster position="bottom-right" theme={toastTheme} richColors closeButton />
      </PanelProvider>
    </TooltipProvider>
  );
}
