import { MODS } from "@/data/engine";
import { useHorizonModule, type RulerSel } from "@/lib/horizon";
import { cn } from "@/lib/utils";

// Overview leads the strip (it's the default landing) and lays out every module at the horizon;
// the modules follow in their usual order, with Analytics last.
const RULER_MODS = [...MODS].sort((a, b) => (a.id === "analytics" ? 1 : b.id === "analytics" ? -1 : 0));
const RULER: { id: RulerSel; name: string; sub: string }[] = [
  { id: "overview", name: "Overview", sub: "Every module at a glance" },
  ...RULER_MODS.map((m) => ({ id: m.id, name: m.name, sub: m.sub })),
];

/** The module selector for the Planning-horizon page: pick a module to see it at the chosen
 *  horizon, or Overview for every module at that horizon. Segmented-ruler look; axis is the
 *  modules (Overview, Demand, Supply…). */
export function ModuleRuler() {
  const { mod, setMod } = useHorizonModule();
  return (
    <div className="flex items-center gap-3">
      <div role="radiogroup" aria-label="Module" className="scroll-x -mx-1 flex-1 px-1 pb-2">
        <div className="grid gap-1 overflow-visible rounded-xl border bg-card p-1 shadow-sm"
          style={{ gridTemplateColumns: `repeat(${RULER.length}, minmax(0,1fr))`, minWidth: RULER.length * 92 }}>
          {RULER.map((m) => {
            const on = m.id === mod;
            return (
              <button
                key={m.id}
                role="radio"
                aria-checked={on}
                data-on={on}
                onClick={() => setMod(m.id)}
                className={cn("ruler-seg rounded-lg px-3 py-1.5 text-left transition-colors hover:bg-accent")}
              >
                <span className="block truncate text-[13px] font-semibold leading-tight">{m.name}</span>
                <span className={cn("block truncate text-[11px] leading-tight", on ? "opacity-85" : "text-muted-foreground")}>{m.sub}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
