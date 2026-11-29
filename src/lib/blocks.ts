// 15-minute block constants and helpers, shared across the demand/supply charts.
// A day has 96 blocks; `blockTime` takes a 0-based block index
// (0 → "00:00", 5 → "01:15", 95 → "23:45").
//
// NOTE: DemandTuneupPanel.tsx keeps its own blockTime that takes a *1-based*
// block number — do not replace it with this one (off-by-one).

export const BLOCKS = 96;

/** "HH:MM" wall-clock time at the start of a 0-based 15-minute block index. */
export const blockTime = (b: number): string =>
  String(Math.floor(b / 4)).padStart(2, "0") + ":" + String((b % 4) * 15).padStart(2, "0");
