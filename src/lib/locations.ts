// The region tree for the Country → State → Discom → Division filters, from the backend's location list
// (GET location/search, every location with its id, code and full name: "India, State01, MP Poorv
// Kshetra"). The levels follow the location ids: a country (100), its states (100 + 2 digits: 10030),
// a state's discoms (+ 2: 1003010) and a discom's divisions (+ 2, code …DIV01: 100301001).
// A discom's zone (east / central / west, the zone-demand / division-demand APIs' `discom`) comes from
// its divisions' names ("MP East Zone, Division01").
// The state's name is also what the division-demand APIs take as `state` (today "State01").
import { useEffect, useState } from "react";
import BASE_URL from "../../BASE_URL";
import { authFetch } from "@/lib/auth";
import type { ZoneId } from "@/lib/zoneDemand";

export interface LocNode { id: number; code: string; name: string; full: string }
export interface DiscomNode extends LocNode { zone: ZoneId | null; divisions: LocNode[] }
export interface StateNode extends LocNode { discoms: DiscomNode[] }
export interface CountryNode extends LocNode { states: StateNode[] }
export interface LocationTree { countries: CountryNode[] }

/** The state the Demand pages show (the APIs' location_id). */
export const STATE_ID = 10030;

let load: Promise<LocationTree> | null = null;

/** The location list, loaded once per page load (a failure is retried next time). */
export function loadLocationTree(): Promise<LocationTree> {
  if (!load) {
    load = (async () => {
      const res = await authFetch(`${BASE_URL}location/search?key=`, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`Failed to load locations (${res.status})`);
      const j = (await res.json()) as { results?: { location_id: number; location_code: string; full_location: string }[] };
      const all: LocNode[] = (j.results ?? []).map((r) => {
        const parts = String(r.full_location ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        return { id: Number(r.location_id), code: String(r.location_code ?? ""), name: parts[parts.length - 1] ?? String(r.location_id), full: r.full_location };
      });
      const len = (n: LocNode) => String(n.id).length;
      const under = (parent: LocNode, digits: number) => all.filter((n) => len(n) === len(parent) + digits && String(n.id).startsWith(String(parent.id)));
      const zoneOf = (divisions: LocNode[]): ZoneId | null => {
        for (const d of divisions) {
          const m = /\b(east|central|west)\s+zone\b/i.exec(d.full);
          if (m) return m[1].toLowerCase() as ZoneId;
        }
        return null;
      };
      const countries: CountryNode[] = all.filter((n) => len(n) === 3).map((c) => ({
        ...c,
        states: under(c, 2).map((s) => ({
          ...s,
          discoms: under(s, 2).map((d) => {
            const divisions = under(d, 2).filter((x) => /DIV\d+$/i.test(x.code));
            return { ...d, zone: zoneOf(divisions), divisions };
          }),
        })),
      }));
      return { countries };
    })();
    load.catch(() => { load = null; });
  }
  return load;
}

/** The location tree (null while it loads or when the API is unreachable). */
export function useLocationTree(): LocationTree | null {
  const [tree, setTree] = useState<LocationTree | null>(null);
  useEffect(() => {
    let live = true;
    loadLocationTree().then((t) => { if (live) setTree(t); }, () => { /* keep the fallback lists */ });
    return () => { live = false; };
  }, []);
  return tree;
}

/** The state node the Demand pages show, and its country. */
export function shownState(tree: LocationTree | null): { country: CountryNode; state: StateNode } | null {
  for (const country of tree?.countries ?? []) {
    const state = country.states.find((s) => s.id === STATE_ID);
    if (state) return { country, state };
  }
  return null;
}

/** The state's name as the division-demand APIs expect it in `state` (today "State01"). */
export async function stateParam(): Promise<string> {
  try {
    return shownState(await loadLocationTree())?.state.name ?? "State01";
  } catch {
    return "State01";
  }
}

/** A discom as the zone / division demand APIs name it: their `discom` value (central / east / west,
 *  shown "East") and `discom_code` ("EZ"), from division-demand/divisions. */
export type DiscomInfo = { name: string; code: string };
let namesLoad: Promise<Record<string, DiscomInfo>> | null = null;

export function loadDiscomNames(): Promise<Record<string, DiscomInfo>> {
  if (!namesLoad) {
    namesLoad = (async () => {
      const shown = shownState(await loadLocationTree());
      if (!shown) return {};
      const out: Record<string, DiscomInfo> = {};
      await Promise.all(shown.state.discoms.filter((d) => d.zone).map(async (d) => {
        let code = "", api: string = d.zone!;
        try {
          const res = await authFetch(`${BASE_URL}division-demand/divisions?${new URLSearchParams({ state: shown.state.name, discom: d.zone! }).toString()}`, { headers: { accept: "application/json" } });
          if (res.ok) {
            const j = (await res.json()) as { discom?: string; discom_code?: string };
            code = String(j.discom_code ?? "");
            api = String(j.discom ?? api);
          }
        } catch { /* the zone id only */ }
        out[d.zone!] = { name: api.charAt(0).toUpperCase() + api.slice(1), code };
      }));
      return out;
    })();
    namesLoad.catch(() => { namesLoad = null; });
  }
  return namesLoad;
}

/** Discom names by zone (east / central / west); null while loading or if the APIs can't be reached. */
export function useDiscomNames(): Record<string, DiscomInfo> | null {
  const [names, setNames] = useState<Record<string, DiscomInfo> | null>(null);
  useEffect(() => {
    let live = true;
    loadDiscomNames().then((n) => { if (live && Object.keys(n).length) setNames(n); }, () => { /* fallback names */ });
    return () => { live = false; };
  }, []);
  return names;
}

/** "East (EZ)" from the APIs, else `fallback` (the fixed name). */
export const discomText = (names: Record<string, DiscomInfo> | null, zone: string, fallback: string) => {
  const n = names?.[zone];
  return n ? (n.code ? `${n.name} (${n.code})` : n.name) : fallback;
};
/** Just the code ("EZ"), else `fallback`. */
export const discomCode = (names: Record<string, DiscomInfo> | null, zone: string, fallback: string) => names?.[zone]?.code || fallback;
