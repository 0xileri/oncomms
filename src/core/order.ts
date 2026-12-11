import type { Trade } from './types';

/**
 * What is known about the order of trades, and what is not.
 *
 * The data gives each trade a second and a block number. Blocks are in a real
 * order. Inside one block the data gives no order: the number in a trade id is
 * a position inside its own transaction, not inside the block. So a block is
 * the smallest step anything here is allowed to depend on.
 */

/** Three-way compare for strings, for the end of a sort comparator. */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Trades by second, then block, then id. The id part only makes the order
 * repeatable: it says nothing about which trade in a block came first. Stored
 * records and their hashes are in this order, so it never changes.
 */
export function sortTrades(trades: Trade[]): Trade[] {
  return [...trades].sort((x, y) => x.ts - y.ts || x.block - y.block || cmp(x.id, y.id));
}

export interface Block {
  block: number;
  ts: number;
  trades: Trade[];
}

/** Group sorted trades into their blocks, oldest block first. */
export function toBlocks(sorted: Trade[]): Block[] {
  const out: Block[] = [];
  for (const t of sorted) {
    const last = out[out.length - 1];
    if (last && last.block === t.block && last.ts === t.ts) last.trades.push(t);
    else out.push({ block: t.block, ts: t.ts, trades: [t] });
  }
  return out;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * The trade that stands for a block's price: the middle one by price (the
 * lower of the two middle ones when the count is even). It is a real trade, so
 * it has a transaction, and it is the same whatever order the block's trades
 * are listed in.
 */
export function middleTrade(trades: Trade[]): Trade {
  const s = [...trades].sort((a, b) => a.priceUsd - b.priceUsd || cmp(a.id, b.id));
  return s[Math.floor((s.length - 1) / 2)]!;
}

/**
 * Drop trades whose price no nearby trade agrees with. A single print at a
 * wildly different price is not called as a high or a low; a real move shows
 * up in the trades around it.
 *
 * "Nearby" is counted in whole blocks: the rest of the trade's own block, plus
 * earlier blocks until they hold at least `reach` trades, plus later blocks
 * the same way. The result does not depend on the order inside a block.
 */
export function withoutPriceOutliers(trades: Trade[], reach = 5, factor = 3): Trade[] {
  const blocks = toBlocks(trades);
  const out: Trade[] = [];
  blocks.forEach((b, i) => {
    const around: number[] = [];
    for (let j = i - 1, n = 0; j >= 0 && n < reach; j--) {
      for (const t of blocks[j]!.trades) around.push(t.priceUsd);
      n += blocks[j]!.trades.length;
    }
    for (let j = i + 1, n = 0; j < blocks.length && n < reach; j++) {
      for (const t of blocks[j]!.trades) around.push(t.priceUsd);
      n += blocks[j]!.trades.length;
    }
    for (const t of b.trades) {
      const near = [...around];
      for (const o of b.trades) if (o !== t) near.push(o.priceUsd);
      if (near.length < 2) {
        out.push(t);
        continue;
      }
      const m = median(near);
      if (m > 0 && t.priceUsd <= m * factor && t.priceUsd >= m / factor) out.push(t);
    }
  });
  return out;
}
