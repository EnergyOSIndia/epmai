// Small request helper shared by the Redux thunks.
//
// Every slice repeated the same three lines for an authenticated GET:
//   const res = await authFetch(url, { headers: { accept: "*/*" } });
//   if (!res.ok) throw new Error(`<label>: ${res.statusText}`);
//   const json = await res.json();
// fetchJson collapses that one pattern. It is used ONLY where the original code
// did exactly this — thunks that special-case a 404, read a custom error body,
// or need the raw Response keep their own fetch (behaviour must not change).
import { authFetch } from "@/lib/auth";

/** Authenticated GET that returns parsed JSON, or throws `${label}: <statusText>`
 *  on a non-2xx response — byte-for-byte the fetch-and-check the slices repeated. */
export async function fetchJson<T>(url: string, label: string): Promise<T> {
  const res = await authFetch(url, { headers: { accept: "*/*" } });
  if (!res.ok) throw new Error(`${label}: ${res.statusText}`);
  return (await res.json()) as T;
}
