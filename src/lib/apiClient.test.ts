// Locks fetchJson's contract: the header it sends, the JSON it returns, and the
// exact error message shape the slices depend on. authFetch is exercised for
// real (no 401 here), with global fetch stubbed.
import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchJson } from "./apiClient";

afterEach(() => vi.restoreAllMocks());

describe("fetchJson", () => {
  it("returns parsed JSON on a 2xx response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ a: 1, rows: [] }), { status: 200 })));
    await expect(fetchJson<{ a: number }>("http://x/y", "Failed")).resolves.toEqual({ a: 1, rows: [] });
  });

  it("throws `${label}: <statusText>` on a non-2xx response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500, statusText: "Internal Server Error" })));
    await expect(fetchJson("http://x/y", "Failed to fetch forecast"))
      .rejects.toThrow("Failed to fetch forecast: Internal Server Error");
  });

  it("sends accept: */* (the header the slices used)", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    await fetchJson("http://x/y", "Failed");
    const init = f.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).accept).toBe("*/*");
  });
});
