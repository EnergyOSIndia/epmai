// Registers the pending / fulfilled / rejected reducers for a "request slot" —
// the X / Xloading / Xerror / XrequestId shape the slices repeat. Behaviour is
// configured with explicit, type-safe lenses (no dynamic string keys), so every
// per-slot variation the slices actually use is expressible without an escape
// hatch into `any`. The slice reducer tests pin that this matches the hand-written
// handlers it replaced.
import type { ActionReducerMapBuilder, AsyncThunk, Draft } from "@reduxjs/toolkit";

export type RequestSlot<S, Returned, Arg> = {
  /** Latest-request-wins guard. Omit for slots that do not dedupe by requestId. */
  requestId?: { get: (s: Draft<S>) => string | null; set: (s: Draft<S>, id: string) => void };
  /** Set the slot's loading flag. Omit for a slot without one. */
  loading?: (s: Draft<S>, v: boolean) => void;
  /** Set the slot's error field. */
  error: (s: Draft<S>, v: string | null) => void;
  /** Apply a successful payload (store data, derive extra fields, clear error…). */
  fulfilled: (s: Draft<S>, payload: Returned, arg: Arg) => void;
  /** Extra mutations on a reported rejection, run before the error is set
   *  (e.g. null the data, or substitute an empty "no data" value). */
  onReject?: (s: Draft<S>, arg: Arg) => void;
  /** Fallback message when the thrown error carries none. */
  fallback: string;
  /** When it returns true for the pending arg, loading is NOT set — a cache-first
   *  "Sync DB" refresh keeps the current data on screen while it re-checks. */
  skipLoading?: (arg: Arg) => boolean;
  /** When it returns false, the rejection is swallowed after clearing loading:
   *  neither onReject nor the error run (a failed Sync leaves data as it was). */
  reportReject?: (arg: Arg) => boolean;
  /** Whether pending clears the error first (default true). */
  clearErrorOnPending?: boolean;
};

/** Add the three async-thunk case reducers for one request slot to `builder`. */
export function addRequestCases<S, Returned, Arg>(
  builder: ActionReducerMapBuilder<S>,
  thunk: AsyncThunk<Returned, Arg, any>,
  slot: RequestSlot<S, Returned, Arg>,
): void {
  const rid = slot.requestId;
  builder
    .addCase(thunk.pending, (state, action) => {
      rid?.set(state, action.meta.requestId);
      if (slot.loading && !slot.skipLoading?.(action.meta.arg)) slot.loading(state, true);
      if (slot.clearErrorOnPending !== false) slot.error(state, null);
    })
    .addCase(thunk.fulfilled, (state, action) => {
      if (rid && action.meta.requestId !== rid.get(state)) return;
      slot.loading?.(state, false);
      slot.fulfilled(state, action.payload, action.meta.arg);
    })
    .addCase(thunk.rejected, (state, action) => {
      if (rid && action.meta.requestId !== rid.get(state)) return;
      slot.loading?.(state, false);
      if (slot.reportReject && !slot.reportReject(action.meta.arg)) return;
      slot.onReject?.(state, action.meta.arg);
      const message = (action.error as { message?: string } | undefined)?.message;
      slot.error(state, message || slot.fallback);
    });
}
