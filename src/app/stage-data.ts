import type { ClipData } from '../core/clip-types';
import { loudestLine } from './site';

/** What the moving parts of the home page need from one clip: small enough to send with the page. */
export interface StageMatch {
  id: string;
  symbol: string;
  counter: string;
  dex: string;
  window: { from: number; to: number };
  /** Price bars: time, open, high, low, close, wallets buying and selling so far, and the buyers' share of the bar's value (-1 with no trades). */
  bars: [number, number, number, number, number, number, number, number][];
  lines: { type: string; ts: number; caption: string; sig: string | null; price: number }[];
  /** Which line is the one that is shouted. */
  loudest: number;
  hashes: { record: string; events: string };
  report: { signature: string; cluster: string } | null;
}

/** Prices to 6 significant digits: the chart needs no more, and the page stays small. */
const p6 = (n: number): number => Number(n.toPrecision(6));

export function stageMatch(clip: ClipData): StageMatch {
  const loud = loudestLine(clip.lines);
  return {
    id: clip.id,
    symbol: clip.token.symbol,
    counter: clip.counterSymbol,
    dex: clip.pool.dex,
    window: clip.window,
    bars: clip.bars.map((b) => [b.t, p6(b.o), p6(b.h), p6(b.l), p6(b.c), b.buyers, b.sellers, b.buyUsd + b.sellUsd > 0 ? Math.round((b.buyUsd / (b.buyUsd + b.sellUsd)) * 100) / 100 : -1]),
    lines: clip.lines.map((l) => ({ type: l.type, ts: l.ts, caption: l.caption, sig: l.sigs[0] ?? null, price: p6(l.priceUsd) })),
    loudest: loud ? clip.lines.indexOf(loud) : 0,
    hashes: { record: clip.hashes.record, events: clip.hashes.events },
    report: clip.report ? { signature: clip.report.signature, cluster: clip.report.cluster } : null,
  };
}
