// Pins the exact markup/class names of the KPI strip (pure JSX, inspected
// without a DOM) so the extraction stays byte-identical to the 8 originals —
// including the tone-vs-plain value-class variants.
import { describe, it, expect } from "vitest";
import { KpiStrip } from "./KpiStrip";

/* eslint-disable @typescript-eslint/no-explicit-any */
describe("KpiStrip", () => {
  it("renders a dc-kpis section of dc-kpi cards with the tone class (default)", () => {
    const el = KpiStrip({ items: [["Peak", "100 MW", "Block 1", "neg"]] }) as any;
    expect(el.type).toBe("section");
    expect(el.props.className).toBe("dc-kpis");
    const card = el.props.children[0];
    expect(card.props.className).toBe("dc-kpi");
    expect(card.key).toBe("Peak");
    const [l, v, n] = card.props.children;
    expect(l.props.className).toBe("l");
    expect(l.props.children).toBe("Peak");
    expect(v.props.className).toBe("v neg"); // tone appended
    expect(v.props.children).toBe("100 MW");
    expect(n.props.className).toBe("n");
    expect(n.props.children).toBe("Block 1");
  });

  it("uses a plain `v` class when tone is false", () => {
    const el = KpiStrip({ items: [["A", "B", "C", ""]], tone: false }) as any;
    const v = el.props.children[0].props.children[1];
    expect(v.props.className).toBe("v");
  });
});
