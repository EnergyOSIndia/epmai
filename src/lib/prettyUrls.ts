import type { LocationRewrite } from "@tanstack/react-router";
import { MODS, TFS, type ModId, type TfId } from "@/data/engine";
import { SUBS } from "@/data/insights";

/**
 * Readable URLs.
 *
 * The app's routes and pages work on short internal ids (`/horizon?h=wk&mod=supply`,
 * `/cell/demand?m=wk&t=tuneup`). The browser shows readable paths instead:
 *
 *   /home                                             ← /   (the Command centre; /command-centre still opens)
 *   /details/week-ahead/demand/tune-up                ← /cell/demand?m=wk&t=tuneup
 *     (cell pages live under the header's Details menu; old /command-centre/demand/week-ahead/…
 *     links still open)
 *   /planning/week-ahead/supply-availability          ← /horizon?h=wk&mod=supply
 *   /planning/week-ahead/overview                     ← /horizon?h=wk&mod=overview  (old …/all-modules still opens)
 *   /modules/demand/month-ahead                       ← /modules/demand?m=mo
 *   /modules/demand/month-ahead/all-horizons          ← /modules/demand/row?m=mo
 *   /snapshot/day-ahead                               ← /snapshot?h=da
 *   /analytics/demand/long-term                       ← /analytics/demand?m=lt
 *
 * Filters stay as query params (`?week=2026-11-09&view=technology`; `view` is the internal `type`).
 * The router's rewrite (`input`: browser → internal, `output`: internal → browser) does the
 * translation, so pages, links and navigate() calls keep using the internal form.
 */

const kebab = (s: string) => s.toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Horizons: da ↔ day-ahead …
const TF_TO = new Map<TfId, string>(TFS.map((t) => [t.id, kebab(t.name)]));
const TF_FROM = new Map<string, TfId>([...TF_TO].map(([id, slug]) => [slug, id]));

// Modules: supply ↔ supply-availability … ("overview" is the Planning horizon's Overview tab).
const MOD_TO = new Map<ModId, string>(MODS.map((m) => [m.id, kebab(m.name)]));
const MOD_FROM = new Map<string, ModId>([...MOD_TO].map(([id, slug]) => [slug, id]));

// Command-centre tabs per module, named after the tab without the module's first word
// ("Demand Tune up" → tune-up); the id is kept when two tabs would get the same name.
const EXTRA_TABS: Partial<Record<ModId, { id: string; n: string }[]>> = {
  supply: [{ id: "bifurcation", n: "Supply Bifurcation" }],
  mi: [{ id: "marketdetail", n: "Market Detail" }],
  opt: [{ id: "exchange", n: "Exchange" }],
};
const TAB_TO = new Map<ModId, Map<string, string>>();
const TAB_FROM = new Map<ModId, Map<string, string>>();
for (const m of MODS) {
  const first = kebab(m.name).split("-")[0] + "-";
  const to = new Map<string, string>(), from = new Map<string, string>();
  for (const t of [...(EXTRA_TABS[m.id] ?? []), ...SUBS[m.id]]) {
    let slug = kebab(t.n);
    if (slug.startsWith(first) && slug.length > first.length) slug = slug.slice(first.length);
    if (from.has(slug) || TF_FROM.has(slug) || slug === "overview") slug = kebab(t.id);
    to.set(t.id, slug); from.set(slug, t.id);
  }
  TAB_TO.set(m.id, to); TAB_FROM.set(m.id, from);
}

const ALL = "overview"; // the Planning horizon's Overview tab (internal mod=overview)
const OLD_ALL = "all-modules"; // its old name: old links still open it
const HORIZON = "horizon"; // browser name of the planning horizon left in the query (internal `h`)
const VIEW = "view"; // browser name of the internal `type` (graph type) param

/** Renames `type` → `view` and `h=wk` → `horizon=week-ahead` (and back), and drops the given
 *  internal keys (those moved into the path). */
function carrySearch(src: URLSearchParams, drop: string[], toBrowser: boolean): URLSearchParams {
  const out = new URLSearchParams();
  src.forEach((v, k) => {
    if (drop.includes(k)) return;
    if (toBrowser && k === "type") out.set(VIEW, v);
    else if (!toBrowser && k === VIEW) out.set("type", v);
    else if (toBrowser && k === "h" && TF_TO.has(v as TfId)) out.set(HORIZON, TF_TO.get(v as TfId)!);
    else if (!toBrowser && k === HORIZON && TF_FROM.has(v)) out.set("h", TF_FROM.get(v)!);
    else out.append(k, v);
  });
  return out;
}

function withPath(url: URL, path: string, search: URLSearchParams): URL {
  const u = new URL(url.href);
  u.pathname = path;
  const qs = search.toString();
  u.search = qs ? `?${qs}` : "";
  return u;
}

/** Internal → browser. Unknown paths pass through unchanged. */
function toBrowser(url: URL): URL | undefined {
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const q = url.searchParams;
  const seg = p.split("/").filter(Boolean);
  const tf = (k: "h" | "m") => { const v = q.get(k); return v ? TF_TO.get(v as TfId) : undefined; };

  // Params a page doesn't use (carried over from the last page, e.g. a cell's `m` / `t`) are dropped.
  // The planning horizon (`h`) is left out too on the Command centre / Overview / Reports … pages:
  // they fall back to the last picked horizon, remembered in the browser (lib/horizon.ts).
  if (p === "/") return withPath(url, "/home", carrySearch(q, ["m", "t", "h"], true));

  if (seg[0] === "cell" && seg[1] && MOD_TO.has(seg[1] as ModId)) {
    const mod = seg[1] as ModId, t = q.get("t");
    const tab = t && t !== "overview" ? TAB_TO.get(mod)?.get(t) ?? t : undefined;
    const parts = ["details", tf("m") ?? TF_TO.get("da")!, MOD_TO.get(mod)!, tab].filter(Boolean);
    return withPath(url, "/" + parts.join("/"), carrySearch(q, ["m", "t", "h"], true));
  }

  if (p === "/horizon") {
    const mod = q.get("mod");
    const modSlug = mod === "overview" ? ALL : mod ? MOD_TO.get(mod as ModId) : undefined;
    const parts = ["planning", tf("h"), modSlug].filter(Boolean);
    return withPath(url, "/" + parts.join("/"), carrySearch(q, ["h", "mod", "m", "t"], true));
  }

  if (p === "/snapshot") return withPath(url, "/" + ["snapshot", tf("h")].filter(Boolean).join("/"), carrySearch(q, ["h", "m", "t"], true));

  // Demand Analytics: the horizon (?m, Long term when none) moves into the path.
  if (p === "/analytics/demand") return withPath(url, "/" + ["analytics", "demand", tf("m") ?? TF_TO.get("lt")].join("/"), carrySearch(q, ["h", "m", "t"], true));

  if (seg[0] === "modules") {
    if (seg.length === 1) return withPath(url, "/" + ["modules", tf("m")].filter(Boolean).join("/"), carrySearch(q, ["m", "t"], true));
    const modSlug = MOD_TO.get(seg[1] as ModId);
    if (!modSlug) return undefined;
    const parts = ["modules", modSlug, tf("m"), seg[2] === "row" ? "all-horizons" : undefined].filter(Boolean);
    return withPath(url, "/" + parts.join("/"), carrySearch(q, ["m", "t"], true));
  }

  // /overview, /reports, /glossary …: only the param renames.
  return q.has("type") || q.has("h") || q.has("m") || q.has("t") ? withPath(url, p, carrySearch(q, ["m", "t", "h"], true)) : undefined;
}

/** Browser → internal. Old internal URLs (/horizon?h=…) also still work. */
function toInternal(url: URL): URL | undefined {
  const seg = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const q = carrySearch(url.searchParams, [], false);
  const set = (k: string, v: string | undefined) => { if (v) q.set(k, v); };

  // The Command centre: /home (old links: /command-centre).
  if (seg[0] === "home" && seg.length === 1) return withPath(url, "/", q);
  if (seg[0] === "command-centre") {
    if (seg.length === 1) return withPath(url, "/", q);
    const mod = MOD_FROM.get(seg[1]);
    if (!mod) return undefined;
    // /command-centre/<module>[/<horizon>][/<tab>]
    let rest = seg.slice(2);
    if (rest[0] && TF_FROM.has(rest[0])) { set("m", TF_FROM.get(rest[0])); rest = rest.slice(1); }
    if (rest[0]) set("t", TAB_FROM.get(mod)?.get(rest[0]) ?? rest[0]);
    return withPath(url, `/cell/${mod}`, q);
  }

  if (seg[0] === "details") {
    // /details/<horizon>/<module>[/<tab>]
    let rest = seg.slice(1);
    if (rest[0] && TF_FROM.has(rest[0])) { set("m", TF_FROM.get(rest[0])); rest = rest.slice(1); }
    const mod = rest[0] ? MOD_FROM.get(rest[0]) : undefined;
    if (!mod) return undefined;
    if (rest[1]) set("t", TAB_FROM.get(mod)?.get(rest[1]) ?? rest[1]);
    return withPath(url, `/cell/${mod}`, q);
  }

  if (seg[0] === "planning") {
    // Either segment may be left out: /planning, /planning/day-ahead, /planning/day-ahead/demand.
    for (const s of seg.slice(1)) {
      if (TF_FROM.has(s)) set("h", TF_FROM.get(s));
      else if (s === ALL || s === OLD_ALL) q.set("mod", "overview");
      else if (MOD_FROM.has(s)) set("mod", MOD_FROM.get(s));
    }
    return withPath(url, "/horizon", q);
  }

  if (seg[0] === "analytics" && seg[1] === "demand") {
    set("m", TF_FROM.get(seg[2] ?? ""));
    return withPath(url, "/analytics/demand", q);
  }

  if (seg[0] === "snapshot") {
    set("h", TF_FROM.get(seg[1] ?? ""));
    return withPath(url, "/snapshot", q);
  }

  if (seg[0] === "modules") {
    if (seg.length === 1) return withPath(url, "/modules", q);
    if (TF_FROM.has(seg[1])) { set("m", TF_FROM.get(seg[1])); return withPath(url, "/modules", q); }
    const mod = MOD_FROM.get(seg[1]);
    if (!mod) return undefined; // an internal id (/modules/demand) — already the internal form
    let rest = seg.slice(2);
    if (rest[0] && TF_FROM.has(rest[0])) { set("m", TF_FROM.get(rest[0])); rest = rest.slice(1); }
    return withPath(url, `/modules/${mod}${rest[0] === "all-horizons" ? "/row" : ""}`, q);
  }

  return url.searchParams.has(VIEW) || url.searchParams.has(HORIZON) ? withPath(url, url.pathname, q) : undefined;
}

export const prettyUrls: LocationRewrite = {
  input: ({ url }) => toInternal(url),
  output: ({ url }) => toBrowser(url),
};

/** Before the router starts: move old hash links (/#/horizon?h=wk…) into the path, and show the
 *  readable form of an internal URL (/horizon?h=wk → /planning/week-ahead). */
export function upgradeHashUrl(): void {
  if (typeof window === "undefined") return;
  const { hash } = window.location;
  if (hash.startsWith("#/")) window.history.replaceState(window.history.state, "", hash.slice(1));
  const here = new URL(window.location.href);
  const internal = toInternal(here) ?? here;
  const pretty = toBrowser(internal) ?? internal;
  if (pretty.href !== here.href) window.history.replaceState(window.history.state, "", pretty.pathname + pretty.search + pretty.hash);
}

// ── Page path (the header's "where am I") ───────────────────────────────────────────────────────

const TF_NAME = new Map<string, string>(TFS.map((t) => [t.id, t.name]));
const MOD_NAME = new Map<string, string>(MODS.map((m) => [m.id, m.name]));
const TAB_NAME = new Map<string, Map<string, string>>(
  MODS.map((m) => [m.id, new Map([...(EXTRA_TABS[m.id] ?? []), ...SUBS[m.id]].map((t) => [t.id, t.n]))]),
);
const PAGE_NAME: Record<string, string> = {
  "/overview": "Overview", "/reports": "Report library", "/glossary": "Glossary & guide",
  "/profile": "Profile", "/theme/legends": "Legend colours",
};

/** The page's place in the app as names, from its internal path and search, e.g.
 *  ["Details", "Day-ahead", "Market Intelligence", "Price forecast band"]. `tf` / `mod` are the
 *  horizon and module a page falls back to when they aren't in the URL (remembered in the browser). */
export function pageTrail(pathname: string, search: Record<string, unknown>, fallback: { tf?: string | null; mod?: string | null } = {}): string[] {
  const p = pathname.replace(/\/+$/, "") || "/";
  const seg = p.split("/").filter(Boolean);
  const str = (k: string) => (typeof search[k] === "string" ? (search[k] as string) : undefined);
  const tf = (v: string | null | undefined) => (v ? TF_NAME.get(v) : undefined);
  const list = (...xs: (string | undefined)[]) => xs.filter((x): x is string => !!x);

  if (p === "/") return ["Home"];
  if (seg[0] === "cell" && seg[1]) {
    const t = str("t");
    return list("Details", tf(str("m") ?? fallback.tf) ?? tf("da"), MOD_NAME.get(seg[1]), t && t !== "overview" ? TAB_NAME.get(seg[1])?.get(t) ?? t : "Overview");
  }
  if (p === "/horizon") {
    const mod = str("mod") ?? fallback.mod ?? "overview";
    return list("Planning horizon", tf(str("h") ?? fallback.tf), mod === "overview" ? "Overview" : MOD_NAME.get(mod));
  }
  if (seg[0] === "modules") {
    if (!seg[1]) return list("Modules", tf(str("m")));
    return list("Modules", MOD_NAME.get(seg[1]), tf(str("m") ?? fallback.tf), seg[2] === "row" ? "All horizons" : undefined);
  }
  if (p === "/snapshot") return list("Snapshot", tf(str("h") ?? fallback.tf));
  if (p === "/analytics/demand") return list("Home", "Demand", "Analytics", tf(str("m")) ?? tf("lt"));
  return [PAGE_NAME[p] ?? seg.map((x) => x.replace(/-/g, " ")).join(" › ")];
}
