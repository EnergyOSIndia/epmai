// EmptyState is pure presentational JSX; invoking it returns a React element
// tree we can inspect without a DOM. This pins the exact class names — which
// ARE the behaviour — so the extraction stays byte-identical to the originals.
import { describe, it, expect } from "vitest";
import { EmptyState } from "./EmptyState";

/* eslint-disable @typescript-eslint/no-explicit-any */
describe("EmptyState", () => {
  it("renders the inner icon+message block by default (no card)", () => {
    const el = EmptyState({ children: "No data" }) as any;
    expect(el.type).toBe("div");
    expect(el.props.className).toBe("flex flex-col items-center gap-2 text-center text-muted-foreground");
    const [, p] = el.props.children;
    expect(p.type).toBe("p");
    expect(p.props.className).toBe("text-[13px]");
    expect(p.props.children).toBe("No data");
  });

  it("wraps in the standard rounded card when `card` is set", () => {
    const el = EmptyState({ card: true, children: "x" }) as any;
    expect(el.props.className).toBe("grid min-h-0 flex-1 place-items-center rounded-xl border bg-card p-6");
    expect(el.props.children.props.className).toBe("flex flex-col items-center gap-2 text-center text-muted-foreground");
  });
});
