import type { ReactNode } from "react";
import { ExchangeChart } from "./ExchangeChart";
import type { BlockPoint, Exchange, Market, MarketDetailData } from "./marketDetailData";

export const CARD = "min-w-0 overflow-hidden rounded-[10px] border border-border bg-card";
export const LABEL_W = 24;

/** One market: the rotated name, one chart card per active exchange, then `after` (the table card). */
export function MarketRow({ market, exchanges, data, pointWidth, currentBlock, height, after, onOpen, only, actual, overlay }: {
  /** Passed to each chart: show only these series. */
  only?: readonly string[];
  /** Forecast charts: the actual values (solid; the forecast in `data` goes dotted). */
  actual?: BlockPoint[];
  /** With `actual`: both all day (an average day) instead of actual up to its last block, forecast after. */
  overlay?: boolean;
  market: Market;
  exchanges: Exchange[];
  data: MarketDetailData;
  pointWidth: number;
  currentBlock: number | null;
  height: number;
  after?: ReactNode;
  /** Click opens the chart full size; without it the charts aren't clickable. */
  onOpen?: (e: Exchange) => void;
}) {
  return (
    <div className="flex gap-2" style={{ height }}>
      <div className="grid shrink-0 place-items-center" style={{ width: LABEL_W }}>
        <span className="-rotate-90 whitespace-nowrap text-[11px] font-bold tracking-[0.15em] text-muted-foreground">{market}</span>
      </div>
      {exchanges.map((e) => (
        <div key={e} className={CARD + " flex-1"}>
          <ExchangeChart exchange={e} data={data[market][e]} pointWidth={pointWidth} currentBlock={currentBlock} height={height - 2} onOpen={onOpen ? () => onOpen(e) : undefined} only={only} actual={actual} overlay={overlay} />
        </div>
      ))}
      {after}
    </div>
  );
}
