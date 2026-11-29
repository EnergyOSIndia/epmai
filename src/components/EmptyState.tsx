import { CalendarDays, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Centered icon + muted message shown on the forecast surfaces when no data is
 *  saved for the chosen period. With `card`, it is wrapped in the standard
 *  rounded card the full-height surfaces use; otherwise it renders the inner
 *  block alone. Consolidated (refactor Step 4) from byte-identical copies in
 *  DemandPeriodForecast, ZoneDemandForecast and DemandDayAhead. */
export function EmptyState({ icon: Icon = CalendarDays, card = false, children }: {
  icon?: LucideIcon;
  card?: boolean;
  children: ReactNode;
}) {
  const inner = (
    <div className="flex flex-col items-center gap-2 text-center text-muted-foreground">
      <Icon className="h-10 w-10" />
      <p className="text-[13px]">{children}</p>
    </div>
  );
  if (!card) return inner;
  return <div className="grid min-h-0 flex-1 place-items-center rounded-xl border bg-card p-6">{inner}</div>;
}
