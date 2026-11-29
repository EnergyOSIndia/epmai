// Pins blockTime (0-based) so the shared helper can't drift from the
// per-component copies it replaced.
import { describe, it, expect } from "vitest";
import { BLOCKS, blockTime } from "./blocks";

describe("blocks", () => {
  it("BLOCKS is 96 (a day of 15-minute blocks)", () => {
    expect(BLOCKS).toBe(96);
  });

  it("blockTime maps a 0-based block index to HH:MM", () => {
    expect(blockTime(0)).toBe("00:00");
    expect(blockTime(1)).toBe("00:15");
    expect(blockTime(5)).toBe("01:15");
    expect(blockTime(48)).toBe("12:00");
    expect(blockTime(95)).toBe("23:45");
  });
});
