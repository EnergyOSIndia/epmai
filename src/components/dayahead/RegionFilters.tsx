import { X } from "lucide-react";
import { KpiCard } from "./KpiCard";
import { ZONES, discomName, type ZoneId } from "@/lib/zoneDemand";

/** Country (India) → State (Madhya Pradesh) → Discom → Division pickers, one KPI card each.
 *  Discom and Division start empty (the state's data shows); × clears a pick, going back up. */
export function RegionFilters({ region, onRegion, division, onDivision, divisions }: {
  region: "mp" | ZoneId;
  onRegion: (r: "mp" | ZoneId) => void;
  division: number | null;
  onDivision: (d: number | null) => void;
  divisions: { location_id: number; division: string }[];
}) {
  const zone = region === "mp" ? null : region;
  const sel = "mt-1.5 h-7 w-full min-w-0 rounded-md border bg-card px-1.5 text-[12px] font-semibold disabled:opacity-50";
  const selIn = sel.replace("mt-1.5 ", "") + " flex-1";
  const clearBtn = "grid h-7 w-7 shrink-0 place-items-center rounded-md border bg-card text-[14px] leading-none text-muted-foreground hover:bg-accent hover:text-foreground";
  return (
    <>
      <KpiCard title="Country" className="bg-muted/60">
        <select aria-label="Country" value="IN" onChange={() => {}} className={sel}><option value="IN">India</option></select>
      </KpiCard>
      <KpiCard title="State" className="bg-muted/60">
        <select aria-label="State" value="MP" onChange={() => {}} className={sel}><option value="MP">Madhya Pradesh</option></select>
      </KpiCard>
      <KpiCard title="Discom" className="bg-muted/60">
        <div className="mt-1.5 flex w-full items-center gap-1">
          <select aria-label="Discom" value={zone ?? ""} onChange={(e) => e.target.value && onRegion(e.target.value as ZoneId)} className={selIn}>
            <option value="" disabled hidden>Select discom</option>
            {ZONES.map((z) => <option key={z.id} value={z.id}>{discomName(z.id)}</option>)}
          </select>
          {zone && <button type="button" aria-label="Clear discom" title="Clear discom" onClick={() => onRegion("mp")} className={clearBtn}><X className="h-3.5 w-3.5" /></button>}
        </div>
      </KpiCard>
      <KpiCard title="Division" className="bg-muted/60">
        <div className="mt-1.5 flex w-full items-center gap-1">
          <select aria-label="Division" value={division ?? ""} disabled={!zone || !divisions.length}
            onChange={(e) => e.target.value && onDivision(Number(e.target.value))} className={selIn}>
            <option value="" disabled hidden>{zone ? "Select division" : "Select a discom first"}</option>
            {divisions.map((d) => <option key={d.location_id} value={d.location_id}>{d.division}</option>)}
          </select>
          {division && <button type="button" aria-label="Clear division" title="Clear division" onClick={() => onDivision(null)} className={clearBtn}><X className="h-3.5 w-3.5" /></button>}
        </div>
      </KpiCard>
    </>
  );
}
