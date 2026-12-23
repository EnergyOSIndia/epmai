import { X } from "lucide-react";
import { KpiCard } from "./KpiCard";
import { ZONES, discomName, type ZoneId } from "@/lib/zoneDemand";
import { discomText, shownState, useDiscomNames, useLocationTree } from "@/lib/locations";

/** Country → State → Discom → Division pickers, one KPI card each. Country, State and Discom come from
 *  the backend's location list (location/search; the fixed India / Madhya Pradesh / three discoms only
 *  while it loads or if it can't be reached); Division from division-demand/divisions.
 *  Discom and Division start empty (the state's data shows); × clears a pick, going back up. */
export function RegionFilters({ region, onRegion, division, onDivision, divisions, locked }: {
  region: "mp" | ZoneId;
  onRegion: (r: "mp" | ZoneId) => void;
  division: number | null;
  onDivision: (d: number | null) => void;
  divisions: { location_id: number; division: string }[];
  /** Discom / Division greyed out with this reason as the tooltip (e.g. Season wise: state only). */
  locked?: string;
}) {
  const zone = region === "mp" ? null : region;
  const tree = useLocationTree();
  const names = useDiscomNames();
  const shown = shownState(tree);
  // Only the state the Demand APIs serve (their `state`, "State01"): other states in the location list
  // (e.g. Maharashtra) have no demand data, so they aren't offered.
  const countryOpts = shown ? tree!.countries.map((c) => ({ value: String(c.id), label: c.name })) : [{ value: "IN", label: "India" }];
  const stateOpts = shown ? [{ value: String(shown.state.id), label: shown.state.name, off: false }] : [{ value: "MP", label: "Madhya Pradesh", off: false }];
  // Discoms by their zone (the zone-demand / division-demand APIs' `discom`), named as the API names them.
  const discomOpts = shown?.state.discoms.some((d) => d.zone)
    // Named as the zone-demand / division-demand APIs name them (central / east / west → "East (EZ)"), in that order.
    ? shown.state.discoms.filter((d) => d.zone).map((d) => ({ value: d.zone as ZoneId, label: discomText(names, d.zone!, d.name) })).sort((a, b) => a.value.localeCompare(b.value))
    : ZONES.map((z) => ({ value: z.id, label: discomName(z.id) }));
  const sel = "mt-1.5 h-7 w-full min-w-0 rounded-md border bg-card px-1.5 text-[12px] font-semibold disabled:opacity-50";
  const selIn = sel.replace("mt-1.5 ", "") + " flex-1";
  const clearBtn = "grid h-7 w-7 shrink-0 place-items-center rounded-md border bg-card text-[14px] leading-none text-muted-foreground hover:bg-accent hover:text-foreground";
  return (
    <>
      <KpiCard title="Country" className="bg-muted/60">
        <select aria-label="Country" value={countryOpts.find((c) => !shown || c.value === String(shown.country.id))?.value} onChange={() => {}} className={sel}>
          {countryOpts.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </KpiCard>
      <KpiCard title="State" className="bg-muted/60">
        <select aria-label="State" value={shown ? String(shown.state.id) : "MP"} onChange={() => {}} className={sel}>
          {stateOpts.map((s) => <option key={s.value} value={s.value} disabled={s.off}>{s.label}{s.off ? " (no data yet)" : ""}</option>)}
        </select>
      </KpiCard>
      <KpiCard title="Discom" className="bg-muted/60">
        <div className="mt-1.5 flex w-full items-center gap-1">
          <select aria-label="Discom" value={zone ?? ""} disabled={!!locked} title={locked} onChange={(e) => e.target.value && onRegion(e.target.value as ZoneId)} className={selIn}>
            <option value="" disabled hidden>Select discom</option>
            {discomOpts.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
          {zone && <button type="button" aria-label="Clear discom" title="Clear discom" onClick={() => onRegion("mp")} className={clearBtn}><X className="h-3.5 w-3.5" /></button>}
        </div>
      </KpiCard>
      <KpiCard title="Division" className="bg-muted/60">
        <div className="mt-1.5 flex w-full items-center gap-1">
          <select aria-label="Division" value={division ?? ""} disabled={!!locked || !zone || !divisions.length} title={locked}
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
