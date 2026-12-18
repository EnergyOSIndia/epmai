import { cn } from "@/lib/utils";

/** `mark` (with the "line" variant) draws the key like the series: a short line, a dot for bars,
 *  a light block for areas. */
export type LegendItem = { key: string; label: string; color: string; dashed?: boolean; mark?: "line" | "bar" | "area" };

/** Clickable legend. "chip": pill with a coloured dot (forecast chart). "line": short coloured
 *  line then the label (weather chart). Hidden series show faded. */
export function InteractiveLegend({ items, hidden, onToggle, variant = "chip", onHover }: {
  items: LegendItem[]; hidden: Set<string>; onToggle: (key: string) => void; variant?: "chip" | "line";
  /** Called with the key under the pointer (null when it leaves), e.g. to highlight that series. */
  onHover?: (key: string | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
      {items.map((it) => {
        const off = hidden.has(it.key);
        return (
          <button key={it.key} type="button" onClick={() => onToggle(it.key)} aria-pressed={!off}
            onMouseEnter={onHover && (() => onHover(it.key))} onMouseLeave={onHover && (() => onHover(null))}
            className={cn("inline-flex items-center gap-1.5 text-[12px] font-medium transition-opacity",
              variant === "chip" ? "rounded-full bg-muted px-2.5 py-1" : "px-1.5 py-0.5",
              off && "opacity-40 line-through")}>
            {variant === "chip" ? (
              <span className="h-2 w-2 rounded-full" style={{ background: it.color }} />
            ) : it.mark === "bar" ? (
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: it.color }} />
            ) : it.mark === "area" ? (
              <span className="h-2 w-4 rounded-[2px] opacity-60" style={{ background: it.color }} />
            ) : (
              <span className="inline-block w-4 border-t-2" style={{ borderColor: it.color, borderStyle: it.dashed ? "dashed" : "solid" }} />
            )}
            {it.label}
          </button>
        );
      })}
    </div>
  );
}
