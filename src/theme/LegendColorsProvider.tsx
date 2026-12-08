import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTheme } from "@/theme/ThemeProvider";
import { LEGENDS, colorOf, lgVar, type LegendKey, type LegendOverrides, type ModeColors } from "@/theme/legendColors";

// ── Storage ────────────────────────────────────────────────────────────────────────────────
// Frontend only for now: the user's colours live in localStorage. When the settings API lands,
// swap these two functions for the GET / PUT calls (the payload is already `LegendOverrides`),
// and default colours can come from the API too by replacing LEGENDS' light / dark values.
const STORE_KEY = "epm.legendColors.v1";

function loadLegendOverrides(): LegendOverrides {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? (v as LegendOverrides) : {};
  } catch { return {}; }
}

function saveLegendOverrides(o: LegendOverrides) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(o)); } catch { /* storage unavailable */ }
}

// ── Provider ───────────────────────────────────────────────────────────────────────────────
type Ctx = {
  overrides: LegendOverrides;
  /** True while the dashboard is drawn dark (dark mode, system dark, or the always-dark palette). */
  isDark: boolean;
  /** The colour a key has right now (the active mode). */
  color: (k: LegendKey) => string;
  setColor: (k: LegendKey, mode: keyof ModeColors, hex: string) => void;
  /** Show a colour on every chart at once without saving it (while a colour picker is dragged).
   *  Only touches that one CSS variable, so it is cheap enough to call on every pointer move. */
  preview: (k: LegendKey, mode: keyof ModeColors, hex: string) => void;
  resetKey: (k: LegendKey) => void;
  resetAll: () => void;
  replaceAll: (o: LegendOverrides) => void;
};
const LegendCtx = createContext<Ctx | null>(null);

function useSystemDark() {
  const q = "(prefers-color-scheme: dark)";
  const [dark, setDark] = useState(() => typeof window !== "undefined" && window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setDark(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return dark;
}

export function LegendColorsProvider({ children }: { children: ReactNode }) {
  const { palette, mode } = useTheme();
  const systemDark = useSystemDark();
  const isDark = palette === "tech" || mode === "dark" || (mode === "system" && systemDark);
  const [overrides, setOverrides] = useState<LegendOverrides>(loadLegendOverrides);

  // Write the --lg-* variables on <html> for the active mode. Inline style wins over any
  // stylesheet, and CSS variables repaint charts without re-rendering them. Only variables whose
  // value changed are written: each write restyles the page.
  const applied = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    const s = document.documentElement.style;
    for (const l of LEGENDS) {
      const name = lgVar(l.key), v = colorOf(l.key, isDark, overrides);
      if (applied.current.get(name) !== v) { s.setProperty(name, v); applied.current.set(name, v); }
    }
  }, [isDark, overrides]);

  const isDarkRef = useRef(isDark);
  useLayoutEffect(() => { isDarkRef.current = isDark; }, [isDark]);

  const update = useCallback((f: (o: LegendOverrides) => LegendOverrides) => {
    setOverrides((prev) => { const next = f(prev); saveLegendOverrides(next); return next; });
  }, []);

  // Stable actions, so memoised rows on the Legends page don't re-render when another key changes.
  const actions = useMemo(() => ({
    setColor: (k: LegendKey, m: keyof ModeColors, hex: string) =>
      update((o) => (o[k]?.[m] === hex ? o : { ...o, [k]: { ...o[k], [m]: hex } })),
    preview: (k: LegendKey, m: keyof ModeColors, hex: string) => {
      if ((m === "dark") !== isDarkRef.current) return;
      const name = lgVar(k);
      if (applied.current.get(name) === hex) return;
      document.documentElement.style.setProperty(name, hex);
      applied.current.set(name, hex);
    },
    resetKey: (k: LegendKey) => update((o) => { if (!o[k]) return o; const n = { ...o }; delete n[k]; return n; }),
    resetAll: () => update(() => ({})),
    replaceAll: (o: LegendOverrides) => update(() => o),
  }), [update]);

  const value = useMemo<Ctx>(() => ({
    overrides, isDark, ...actions,
    color: (k) => colorOf(k, isDark, overrides),
  }), [overrides, isDark, actions]);

  return <LegendCtx.Provider value={value}>{children}</LegendCtx.Provider>;
}

export function useLegendColors() {
  const c = useContext(LegendCtx);
  if (!c) throw new Error("useLegendColors must be used inside <LegendColorsProvider>");
  return c;
}
