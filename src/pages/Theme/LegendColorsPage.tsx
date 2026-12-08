import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Download, Moon, RotateCcw, Search, Sun, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLegendColors } from "@/theme/LegendColorsProvider";
import {
  CARD_BG, LEGENDS, LEGEND_GROUPS, colorOf, isLegendKey, visibilityWarnings,
  type LegendDef, type LegendGroupId, type LegendKey, type LegendOverrides, type ModeColors,
} from "@/theme/legendColors";
import { cn } from "@/lib/utils";

type Mode = "light" | "dark";
const HEX = /^#[0-9a-f]{6}$/i;

/** Theme → Legend colours: one colour per chart series, used by every chart on the dashboard.
 *  Changes apply at once and are kept in this browser (the settings API will store them later). */
export function LegendColorsPage() {
  const { overrides, isDark, setColor, preview, resetKey, resetAll, replaceAll } = useLegendColors();
  const [q, setQ] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const warnings = useMemo(() => visibilityWarnings(overrides), [overrides]);
  // Per key, as one string, so a row re-renders only when its own warnings change.
  const warnText = useMemo(() => {
    const m = new Map<LegendKey, string>();
    for (const w of warnings) m.set(w.key, (m.get(w.key) ? m.get(w.key) + "\n" : "") + `${w.mode === "dark" ? "Dark" : "Light"}: ${w.text}`);
    return m;
  }, [warnings]);
  const custom = Object.keys(overrides).length;
  const match = (l: LegendDef) => !q.trim() || `${l.label} ${l.usedIn}`.toLowerCase().includes(q.trim().toLowerCase());

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(overrides, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "legend-colors.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importJson = async (f: File | undefined) => {
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text()) as Record<string, Partial<Record<Mode, string>>>;
      const clean: LegendOverrides = {};
      for (const [k, v] of Object.entries(raw ?? {})) {
        if (!isLegendKey(k) || !v || typeof v !== "object") continue;
        const e: Partial<Record<Mode, string>> = {};
        if (typeof v.light === "string" && HEX.test(v.light)) e.light = v.light;
        if (typeof v.dark === "string" && HEX.test(v.dark)) e.dark = v.dark;
        if (e.light || e.dark) clean[k] = e;
      }
      replaceAll(clean);
    } catch { window.alert("That file is not a legend-colours export."); }
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <div className="mx-auto max-w-6xl pb-10">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Legend colours</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            One colour per chart series, shared by every chart on the dashboard. Each series has a light-mode and a
            dark-mode colour; changes apply straight away. You are viewing the {isDark ? "dark" : "light"} theme.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a series…" aria-label="Find a series"
              className="h-8 w-48 rounded-md border bg-background pl-8 pr-2 text-sm outline-none focus:ring-2 focus:ring-ring" />
          </div>
          <Button variant="outline" size="sm" onClick={exportJson}><Download className="h-3.5 w-3.5" />Export</Button>
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" />Import</Button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => importJson(e.target.files?.[0])} />
          <Button variant="outline" size="sm" disabled={!custom}
            onClick={() => { if (window.confirm("Put every legend back to its default colour?")) resetAll(); }}>
            <RotateCcw className="h-3.5 w-3.5" />Reset all{custom ? ` (${custom})` : ""}
          </Button>
        </div>
      </div>

      {warnings.length > 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-[var(--warn-soft)] px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            {warnings.length} colour {warnings.length === 1 ? "choice" : "choices"} may be hard to see on a chart. They are
            marked below; pick a stronger or more different colour.
          </span>
        </div>
      )}

      <nav aria-label="Legend groups" className="mb-4 flex flex-wrap gap-1.5">
        {LEGEND_GROUPS.filter((g) => LEGENDS.some((l) => l.group === g.id && match(l))).map((g) => (
          <a key={g.id} href={`#lg-${g.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`lg-${g.id}`)?.scrollIntoView({ behavior: "smooth" }); }}
            className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">{g.name}</a>
        ))}
      </nav>

      <div className="space-y-5">
        {LEGEND_GROUPS.map((g) => {
          const rows = LEGENDS.filter((l) => l.group === g.id && match(l));
          if (!rows.length) return null;
          return (
            <section key={g.id} id={`lg-${g.id}`} className="scroll-mt-4 overflow-hidden rounded-xl border bg-card">
              <header className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">{g.name}</h2>
                  {g.note && <p className="mt-0.5 text-xs text-muted-foreground">{g.note}</p>}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{rows.length} series</span>
              </header>
              <div className="grid gap-3 border-b bg-muted/30 p-3 md:grid-cols-2">
                <GroupPreview group={g.id} mode="light" overrides={overrides} sig={groupSig(g.id, false, overrides)} />
                <GroupPreview group={g.id} mode="dark" overrides={overrides} sig={groupSig(g.id, true, overrides)} />
              </div>
              <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_2rem] gap-3 px-4 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:grid">
                <span>Series</span>
                <span className="flex items-center gap-1"><Sun className="h-3 w-3" />Light mode</span>
                <span className="flex items-center gap-1"><Moon className="h-3 w-3" />Dark mode</span>
                <span />
              </div>
              <ul className="divide-y">
                {rows.map((l) => (
                  <Row key={l.key} l={l} ov={overrides[l.key]} warn={warnText.get(l.key) ?? ""}
                    setColor={setColor} preview={preview} resetKey={resetKey} />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** The colours of one group in one mode, as a string: GroupPreview redraws only when it changes. */
const groupSig = (g: LegendGroupId, dark: boolean, o: LegendOverrides) =>
  LEGENDS.filter((l) => l.group === g).map((l) => colorOf(l.key, dark, o)).join();

type Actions = {
  setColor: (k: LegendKey, m: keyof ModeColors, hex: string) => void;
  preview: (k: LegendKey, m: keyof ModeColors, hex: string) => void;
  resetKey: (k: LegendKey) => void;
};

/** One series. Memoised: changing one colour re-renders that row only, not all of them. */
const Row = memo(function Row({ l, ov, warn, setColor, preview, resetKey }: Actions & {
  l: LegendDef; ov: Partial<ModeColors> | undefined; warn: string;
}) {
  const changed = !!ov;
  const own: LegendOverrides = ov ? { [l.key]: ov } : {};
  return (
    <li className="grid grid-cols-1 items-center gap-3 px-4 py-2.5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_2rem]">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <Mark mark={l.mark} color={colorOf(l.key, false, own)} bg={CARD_BG.light} />
          <span className="truncate text-sm font-medium">{l.label}</span>
          {changed && <span className="rounded bg-primary/10 px-1.5 py-px text-[10px] font-semibold text-primary">Custom</span>}
        </div>
        <div className="mt-0.5 truncate text-xs text-muted-foreground">{l.usedIn}</div>
        {warn && warn.split("\n").map((w) => (
          <div key={w} className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3 w-3 shrink-0" />{w}
          </div>
        ))}
      </div>
      {(["light", "dark"] as const).map((m) => (
        <ColorField key={m} k={l.key} mode={m} value={colorOf(l.key, m === "dark", own)} isDefault={!ov?.[m]}
          def={m === "dark" ? l.dark : l.light} mark={l.mark} label={`${l.label}, ${m} mode`} setColor={setColor} preview={preview} />
      ))}
      <button type="button" onClick={() => resetKey(l.key)} disabled={!changed} title="Back to default" aria-label={`Reset ${l.label}`}
        className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30">
        <RotateCcw className="h-3.5 w-3.5" />
      </button>
    </li>
  );
});

/** How long the picker must rest before its colour is saved (and the page re-checks visibility). */
const SAVE_AFTER_MS = 250;

function ColorField({ k, mode, value, def, isDefault, mark, label, setColor, preview }: Omit<Actions, "resetKey"> & {
  k: LegendKey; mode: Mode; value: string; def: string; isDefault: boolean; mark: LegendDef["mark"]; label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // While the picker is dragged: the swatch and charts follow it at once (one CSS variable),
  // and the colour is saved once it rests, not on every pointer move.
  const [live, setLive] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<string | null>(null);
  const commit = () => {
    window.clearTimeout(timer.current);
    if (pending.current) setColor(k, mode, pending.current);
    pending.current = null;
    setLive(null);
  };
  const commitRef = useRef(commit);
  useEffect(() => { commitRef.current = commit; });
  useEffect(() => () => commitRef.current(), []);

  const pick = (hex: string) => {
    setLive(hex);
    preview(k, mode, hex);
    pending.current = hex;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(commit, SAVE_AFTER_MS);
  };

  const shownColor = live ?? value;
  const shown = draft ?? shownColor.toUpperCase();
  return (
    <div className="flex items-center gap-2">
      <span className="md:hidden">{mode === "dark" ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}</span>
      <label className="relative grid h-8 w-14 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-md border"
        style={{ background: CARD_BG[mode] }} title="Pick a colour">
        <Mark mark={mark} color={shownColor} bg={CARD_BG[mode]} wide />
        <input type="color" value={shownColor.toLowerCase()} onChange={(e) => pick(e.target.value.toUpperCase())} onBlur={commit}
          aria-label={label} className="absolute inset-0 cursor-pointer opacity-0" />
      </label>
      <input value={shown} spellCheck={false} aria-label={`${label} hex`}
        onChange={(e) => {
          const v = e.target.value.startsWith("#") ? e.target.value : "#" + e.target.value;
          setDraft(v);
          if (HEX.test(v)) pick(v.toUpperCase());
        }}
        onBlur={() => { setDraft(null); commit(); }}
        className={cn("h-8 w-[5.5rem] rounded-md border bg-background px-2 font-mono text-xs uppercase outline-none focus:ring-2 focus:ring-ring",
          draft != null && !HEX.test(draft) && "border-destructive")} />
      {!isDefault && (
        <button type="button" onClick={() => setColor(k, mode, def)} title={`Default ${def}`}
          className="h-4 w-4 shrink-0 rounded-full border" style={{ background: def }} aria-label="Use default colour" />
      )}
    </div>
  );
}

/** The series' own mark: a line, dashed line, bar or area swatch. */
function Mark({ mark, color, bg, wide }: { mark: LegendDef["mark"]; color: string; bg: string; wide?: boolean }) {
  const w = wide ? 40 : 22, h = 14;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="shrink-0 rounded-sm" style={{ background: wide ? undefined : bg }}>
      {mark === "line" && <line x1={2} x2={w - 2} y1={h / 2} y2={h / 2} stroke={color} strokeWidth={2.5} strokeLinecap="round" />}
      {mark === "dash" && <line x1={2} x2={w - 2} y1={h / 2} y2={h / 2} stroke={color} strokeWidth={2.5} strokeDasharray="5 3" />}
      {mark === "bar" && <rect x={3} y={2} width={w - 6} height={h - 4} rx={2} fill={color} />}
      {(mark === "area" || mark === "stack") && <rect x={3} y={2} width={w - 6} height={h - 4} rx={2} fill={color} fillOpacity={0.45} stroke={color} strokeWidth={1.5} />}
    </svg>
  );
}

/** A small mock chart with every series of the group drawn the way the dashboard draws them, on a
 *  light or dark card, so you can see whether they stay apart. Bars / areas go under lines. */
const GroupPreview = memo(function GroupPreview({ group, mode, overrides }: { group: LegendGroupId; mode: Mode; overrides: LegendOverrides; sig: string }) {
  const items = LEGENDS.filter((l) => l.group === group);
  const W = 520, H = 120, N = 24, pad = 8;
  const x = (i: number) => pad + (i / (N - 1)) * (W - 2 * pad);
  const stack = items.filter((l) => l.mark === "stack");
  const fills = items.filter((l) => l.mark === "bar" || l.mark === "area");
  const lines = items.filter((l) => l.mark === "line" || l.mark === "dash");
  const wave = (k: number, i: number) => 0.5 + 0.28 * Math.sin(i / 3.2 + k * 1.3) + 0.12 * Math.cos(i / 1.7 + k);
  const y = (v: number) => H - pad - v * (H - 2 * pad);
  const bw = ((W - 2 * pad) / N) * 0.8 / Math.max(1, fills.filter((f) => f.mark === "bar").length);
  const fg = mode === "dark" ? "#DCEBE8" : "#1A2332";

  return (
    <figure className="overflow-hidden rounded-lg border" style={{ background: CARD_BG[mode] }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[110px] w-full" preserveAspectRatio="none" aria-hidden>
        {[0.25, 0.5, 0.75].map((t) => <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} stroke={fg} strokeOpacity={0.08} />)}
        {stack.map((l, k) => {
          // Stacked series: bands on top of each other, the way supply stacks are drawn.
          const n = stack.length, h = 0.85 / n;
          const lvl = (j: number, i: number) => j * h * (0.75 + 0.5 * wave(j, i));
          const top = Array.from({ length: N }, (_, i) => `${x(i)},${y(lvl(k + 1, i))}`).join(" ");
          const base = Array.from({ length: N }, (_, i) => `${x(N - 1 - i)},${y(lvl(k, N - 1 - i))}`).join(" ");
          return <polygon key={l.key} points={`${top} ${base}`} fill={colorOf(l.key, mode === "dark", overrides)} />;
        })}
        {fills.map((l, k) => {
          const c = colorOf(l.key, mode === "dark", overrides);
          if (l.mark === "area") {
            const top = Array.from({ length: N }, (_, i) => `${x(i)},${y(0.12 + 0.22 * wave(k, i) + k * 0.18)}`).join(" ");
            const base = Array.from({ length: N }, (_, i) => `${x(N - 1 - i)},${y(k * 0.18)}`).join(" ");
            return <polygon key={l.key} points={`${top} ${base}`} fill={c} fillOpacity={0.55} stroke={c} strokeWidth={1.2} />;
          }
          const bi = fills.filter((f) => f.mark === "bar").indexOf(l);
          return Array.from({ length: N }, (_, i) => {
            const v = 0.15 + 0.35 * wave(k + 3, i);
            return <rect key={l.key + i} x={x(i) - (bw * fills.length) / 2 + bi * bw} y={y(v)} width={bw * 0.92} height={y(0) - y(v)} fill={c} fillOpacity={0.8} />;
          });
        })}
        {lines.map((l, k) => {
          const c = colorOf(l.key, mode === "dark", overrides);
          const pts = Array.from({ length: N }, (_, i) => `${x(i)},${y(0.35 + 0.45 * wave(k, i) * 0.9)}`).join(" ");
          return <polyline key={l.key} points={pts} fill="none" stroke={c} strokeWidth={2} strokeDasharray={l.mark === "dash" ? "6 4" : undefined} strokeLinejoin="round" />;
        })}
      </svg>
      <figcaption className="flex flex-wrap gap-x-3 gap-y-1 border-t px-2.5 py-1.5 text-[11px]"
        style={{ color: fg, borderColor: mode === "dark" ? "#2A3646" : "#E5E7EB" }}>
        {mode === "dark" ? <Moon className="h-3 w-3 self-center opacity-70" /> : <Sun className="h-3 w-3 self-center opacity-70" />}
        {items.map((l) => (
          <span key={l.key} className="flex items-center gap-1">
            <Mark mark={l.mark} color={colorOf(l.key, mode === "dark", overrides)} bg="transparent" />{l.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}, (a, b) => a.sig === b.sig && a.group === b.group && a.mode === b.mode);
