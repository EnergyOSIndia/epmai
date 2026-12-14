// price-forecast-graph blocks → Market Detail's block points, for the Price forecast band charts.
import { BLOCKS, type BlockPoint } from "./marketDetailData";
import type { PfBlock } from "@/data/priceForecastGraph";

/** The forecast's series (by the chart's series names). */
export const FORECAST_ONLY = ["Buy", "Sell", "MCP", "MCV"] as const;

const byBlock = (blocks: PfBlock[] | undefined) => new Map((blocks ?? []).map((b) => [b.Block, b]));

/** The forecast values (Buy = pb, Sell = sb, MCV, MCP); no ACP / ACV. */
export function toPoints(blocks: PfBlock[] | undefined): BlockPoint[] {
  const by = byBlock(blocks);
  return Array.from({ length: BLOCKS }, (_, i) => {
    const b = by.get(i + 1);
    return { block: i + 1, buyMW: b?.pb ?? null, sellMW: b?.sb ?? null, mcvMW: b?.mcv ?? null, acvMW: null, mcpPrice: b?.mcp ?? null, acpPrice: null };
  });
}

/** The actual values in the same shape (Buy = actual_pb, Sell = actual_sb, MCV, MCP). */
export function toActualPoints(blocks: PfBlock[] | undefined): BlockPoint[] {
  const by = byBlock(blocks);
  return Array.from({ length: BLOCKS }, (_, i) => {
    const b = by.get(i + 1);
    return { block: i + 1, buyMW: b?.actual_pb ?? null, sellMW: b?.actual_sb ?? null, mcvMW: b?.actual_mcv ?? null, acvMW: null, mcpPrice: b?.actual_mcp ?? null, acpPrice: null };
  });
}

/** Actual where there is one, else the forecast (for the peak MCP / MU chips). */
export function blendPoints(forecast: BlockPoint[], actual: BlockPoint[]): BlockPoint[] {
  return forecast.map((f, i) => {
    const a = actual[i];
    return { ...f, buyMW: a.buyMW ?? f.buyMW, sellMW: a.sellMW ?? f.sellMW, mcvMW: a.mcvMW ?? f.mcvMW, mcpPrice: a.mcpPrice ?? f.mcpPrice };
  });
}

export const hasValues = (pts: BlockPoint[]) => pts.some((p) => p.buyMW != null || p.sellMW != null || p.mcpPrice != null || p.mcvMW != null);
