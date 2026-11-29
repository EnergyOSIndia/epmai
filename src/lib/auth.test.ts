// Characterization tests for the pure/response-parsing helpers in auth.ts.
// extractTokens and readApiError encode the exact shapes this app's backend
// returns (snake_case, camelCase, nested under tokens/data, FastAPI error
// bodies). Lock them in before any refactor of the auth/data layer.
import { describe, it, expect } from "vitest";
import { extractTokens, readApiError } from "./auth";

describe("extractTokens", () => {
  it("reads snake_case access/refresh tokens", () => {
    expect(extractTokens({ access_token: "a", refresh_token: "r" })).toEqual({ access: "a", refresh: "r" });
  });

  it("reads camelCase and short aliases", () => {
    expect(extractTokens({ accessToken: "a", refreshToken: "r" })).toEqual({ access: "a", refresh: "r" });
    expect(extractTokens({ access: "a", refresh: "r" })).toEqual({ access: "a", refresh: "r" });
  });

  it("reads tokens nested under `tokens` or `data`", () => {
    expect(extractTokens({ tokens: { access_token: "a", refresh_token: "r" } })).toEqual({ access: "a", refresh: "r" });
    expect(extractTokens({ data: { accessToken: "a" } })).toEqual({ access: "a", refresh: null });
  });

  it("returns null for missing or empty-string tokens", () => {
    expect(extractTokens({})).toEqual({ access: null, refresh: null });
    expect(extractTokens({ access_token: "" })).toEqual({ access: null, refresh: null });
  });
});

describe("readApiError", () => {
  const res = (body: unknown, status = 400) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("returns a string detail as-is", async () => {
    expect(await readApiError(res({ detail: "nope" }), "fb")).toBe("nope");
  });

  it("reads { detail: { message } } (business errors)", async () => {
    expect(await readApiError(res({ detail: { code: "x", message: "bad thing" } }), "fb")).toBe("bad thing");
  });

  it("joins { detail: [ { msg } ] } (422 validation errors)", async () => {
    const body = { detail: [{ msg: "field a required" }, { msg: "field b invalid" }] };
    expect(await readApiError(res(body, 422), "fb")).toBe("field a required; field b invalid");
  });

  it("falls back to top-level message, then to the fallback", async () => {
    expect(await readApiError(res({ message: "top level" }), "fb")).toBe("top level");
    expect(await readApiError(res({ unrelated: 1 }), "fb")).toBe("fb");
  });

  it("uses the fallback for a non-JSON body", async () => {
    const bad = new Response("<html>502</html>", { status: 502 });
    expect(await readApiError(bad, "fallback-msg")).toBe("fallback-msg");
  });
});
