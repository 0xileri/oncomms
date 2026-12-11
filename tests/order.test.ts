import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJson, hashOf } from '../src/core/canonical';
import { DETECTOR_VERSION, detect, detectorVersionOf } from '../src/core/detect';
import { detectV1 } from '../src/core/detect-v1';
import { factsForClip } from '../src/core/facts';
import { pricer } from '../src/core/liquidity';
import { middleTrade, toBlocks, withoutPriceOutliers } from '../src/core/order';
import type { LiquidityEvent, Trade, TradeRecord } from '../src/core/types';

const T0 = 1_800_000_000;

let seq = 0;
function trade(p: Partial<Trade> & { ts: number }): Trade {
  seq++;
  return {
    id: `t${String(seq).padStart(6, '0')}`,
    sig: `sig${seq}`,
    block: p.ts * 2,
    wallet: `wallet${seq}`,
    side: 'buy',
    tokenAmount: 1000,
    usd: 10,
    priceUsd: 0.001,
    anomalous: false,
    ...p,
  };
}

function record(trades: Trade[], extra: Partial<TradeRecord> = {}): TradeRecord {
  const ts = trades.map((t) => t.ts);
  return {
    version: 1,
    detector: 2,
    network: 'solana',
    pool: { address: 'Pool1111', name: 'TEST / SOL', dex: 'pumpswap', createdAt: null },
    token: { address: 'TokenMint', symbol: 'TEST' },
    counterToken: { address: 'SolMint', symbol: 'SOL' },
    window: { from: Math.min(...ts), to: Math.max(...ts) },
    trades,
    candles: [],
    liquidity: [],
    liquidityCoverage: 'none',
    source: { api: 'coingecko-pro', fetchedAt: T0, windowShortened: false, candleSeconds: 60 },
    ...extra,
  };
}

function background(n: number, start = T0, step = 2): Trade[] {
  return Array.from({ length: n }, (_, i) => trade({ ts: start + i * step, side: i % 2 ? 'sell' : 'buy', usd: 5 + (i % 7), priceUsd: 0.001 }));
}

const find = (r: TradeRecord, type: string) => detect(r).events.filter((e) => e.type === type);

/**
 * The same trades with the ids inside every block handed out in the opposite
 * order. Ids are the only thing that orders trades inside a block, so this is
 * "the other order" the block could have been listed in.
 */
function otherOrderInsideBlocks(trades: Trade[]): Trade[] {
  const byBlock = new Map<number, Trade[]>();
  for (const t of trades) byBlock.set(t.block, [...(byBlock.get(t.block) ?? []), t]);
  const out: Trade[] = [];
  for (const list of byBlock.values()) {
    const ids = list.map((t) => t.id).sort();
    const sorted = [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
    sorted.forEach((t, i) => out.push({ ...t, id: ids[ids.length - 1 - i]! }));
  }
  return out;
}

/** What a line could state: everything about an event except which transactions it links. */
function stated(r: TradeRecord): string {
  const list = detect(r);
  return canonicalJson({
    events: list.events.map((e) => ({ id: e.id, ts: e.ts, data: e.data, score: e.score })),
    selected: list.selected,
    facts: factsForClip(list).map((f) => ({ id: f.id, time: f.time, facts: f.facts })),
  });
}

describe('detector versions', () => {
  it('reads a record with no detector field with version 1, and a new record with the current version', () => {
    const old = record(background(60), { detector: undefined });
    expect(detectorVersionOf(old)).toBe(1);
    expect(canonicalJson(detect(old))).toBe(canonicalJson(detectV1(old)));
    expect(detect(old).detector).toBeUndefined();
    const fresh = record(background(60));
    expect(detectorVersionOf(fresh)).toBe(DETECTOR_VERSION);
    expect(detect(fresh).detector).toBe(2);
  });

  it('lets a caller ask for a version by name', () => {
    const r = record(background(60));
    expect(canonicalJson(detect(r, { version: 1 }))).toBe(canonicalJson(detectV1(r)));
  });

  it('keeps the hashes of the shipped samples', () => {
    for (const name of ['collapse-cat', 'comeback-rumors', 'pump-qepe']) {
      const rec = JSON.parse(readFileSync(`records/${name}.json`, 'utf8')) as TradeRecord;
      const clip = JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as { hashes: { record: string; events: string } };
      expect(hashOf(rec)).toBe(clip.hashes.record);
      expect(hashOf(detect(rec))).toBe(clip.hashes.events);
    }
  });
});

describe('order inside a block', () => {
  /** Busy blocks: several trades per block, buys and sells mixed, prices moving. */
  function busy(): Trade[] {
    const out: Trade[] = [];
    for (let b = 0; b < 120; b++) {
      const size = 1 + ((b * 7) % 5);
      for (let i = 0; i < size; i++) {
        // Stretches of one-sided blocks, so there are runs and flips to find.
        const side = b % 40 < 18 ? 'buy' : b % 40 < 36 ? 'sell' : (b + i) % 2 ? 'buy' : 'sell';
        const drift = b < 60 ? 1 - b * 0.006 : 0.64 + (b - 60) * 0.01;
        out.push(trade({ ts: T0 + b, side, usd: 20 + ((b * 13 + i * 5) % 60), priceUsd: 0.001 * drift * (1 + i * 0.004) }));
      }
    }
    return out;
  }

  it('states the same facts whichever way the trades inside each block are listed', () => {
    const trades = busy();
    const a = record(trades);
    const b = record(otherOrderInsideBlocks(trades));
    expect(detect(a).events.map((e) => e.type)).toEqual(expect.arrayContaining(['buy_run', 'sell_run', 'pressure_flip', 'new_low', 'full_time']));
    expect(stated(b)).toBe(stated(a));
  });

  it('version 1 did depend on that order, which is why it is kept only for old records', () => {
    const trades = busy();
    const facts = (r: TradeRecord): string => canonicalJson(detect(r, { version: 1 }).events.map((e) => e.data));
    expect(facts(record(otherOrderInsideBlocks(trades)))).not.toBe(facts(record(trades)));
  });

  it('counts a run in whole blocks: a block with both sides ends it and belongs to none', () => {
    const trades = [
      ...Array.from({ length: 9 }, (_, i) => trade({ ts: T0 + i, side: 'sell' })),
      // One block holding a sell and a buy. Whether the sell came first is not known.
      trade({ ts: T0 + 9, side: 'sell' }),
      trade({ ts: T0 + 9, side: 'buy' }),
      ...Array.from({ length: 3 }, (_, i) => trade({ ts: T0 + 10 + i, side: 'buy' })),
    ];
    const run = find(record(trades), 'sell_run')[0]!;
    expect(run.data.count).toBe(9);
    expect(run.data.seconds).toBe(8);
  });

  it('takes the opening and closing prices from the middle trade of the first and last block', () => {
    const open = [0.001, 0.0012, 0.0011].map((priceUsd) => trade({ ts: T0, priceUsd }));
    const close = [0.0021, 0.002, 0.0023].map((priceUsd) => trade({ ts: T0 + 200, priceUsd }));
    const middle = Array.from({ length: 30 }, (_, i) => trade({ ts: T0 + 10 + i * 5, priceUsd: 0.0011 + i * 0.00003 }));
    const list = detect(record([...open, ...middle, ...close]));
    expect(list.events.find((e) => e.type === 'kickoff')!.data.priceUsd).toBe(0.0011);
    expect(list.events.find((e) => e.type === 'full_time')!.data.priceUsd).toBe(0.0021);
  });

  it('the middle trade of a block does not depend on how the block is listed', () => {
    const block = [0.5, 0.2, 0.9, 0.4].map((priceUsd) => trade({ ts: T0, priceUsd }));
    expect(middleTrade(block).priceUsd).toBe(0.4);
    expect(middleTrade([...block].reverse()).priceUsd).toBe(0.4);
    expect(toBlocks(block).length).toBe(1);
  });

  it('drops a stray print whichever place it has in its block', () => {
    const stray = trade({ ts: T0 + 20, priceUsd: 0.00000001 });
    const same = [trade({ ts: T0 + 20 }), trade({ ts: T0 + 20 })];
    const around = [...background(10), ...background(10, T0 + 30)];
    for (const block of [[stray, ...same], [...same, stray]]) {
      const kept = withoutPriceOutliers([...around.slice(0, 10), ...block, ...around.slice(10)]);
      expect(kept).not.toContain(stray);
      expect(kept.length).toBe(22);
    }
  });
});

describe('comeback', () => {
  it('is not called when the price only fell: a higher price in the same second as the low is not a recovery', () => {
    const trades = [
      ...Array.from({ length: 38 }, (_, i) => trade({ ts: T0 + i % 30, block: (T0 + (i % 30)) * 2, priceUsd: 1 })),
      // One second: 8 trades at the old price and then the sells that take it down.
      ...Array.from({ length: 8 }, () => trade({ ts: T0 + 30, block: T0 * 2 + 60, priceUsd: 1 })),
      ...Array.from({ length: 6 }, () => trade({ ts: T0 + 30, block: T0 * 2 + 61, priceUsd: 0.7, side: 'sell' })),
      ...Array.from({ length: 30 }, (_, i) => trade({ ts: T0 + 31 + i, priceUsd: 0.7, side: 'sell' })),
    ];
    const r = record(trades);
    expect(find(r, 'new_low')[0]!.data.pctFromKickoff).toBe(-30);
    expect(find(r, 'comeback')).toEqual([]);
    // Version 1 called it.
    expect(detect(r, { version: 1 }).events.some((e) => e.type === 'comeback')).toBe(true);
  });

  it('is called when a later second trades higher', () => {
    const trades = [
      ...background(20),
      ...Array.from({ length: 8 }, (_, i) => trade({ ts: T0 + 100 + i, priceUsd: 0.0005, side: 'sell' })),
      ...Array.from({ length: 8 }, (_, i) => trade({ ts: T0 + 160 + i, priceUsd: 0.0008 })),
    ];
    expect(find(record(trades), 'comeback')[0]!.data).toMatchObject({ pctFromLow: 60, seconds: 60 });
  });
});

describe('the list opens with kick-off and closes with full time', () => {
  const liquidity = (kind: LiquidityEvent['kind'], ts: number): LiquidityEvent => ({ sig: `${kind}${ts}`, ts, wallet: 'LP', kind, usd: 50000, source: 'coingecko' });

  it('puts a removal after the last trade before full time', () => {
    const r = record(background(31), { window: { from: T0, to: T0 + 120 }, liquidity: [liquidity('remove', T0 + 90)], liquidityCoverage: 'coingecko' });
    const list = detect(r);
    expect(list.events.slice(-2).map((e) => e.type)).toEqual(['liquidity_remove', 'full_time']);
    expect(list.selected.slice(-2)).toEqual(['liquidity_remove-1', 'full_time-1']);
    const fullTime = list.events[list.events.length - 1]!;
    expect(fullTime.ts).toBe(T0 + 90);
    // How long trading lasted is still measured between the first and the last trade.
    expect(fullTime.data.seconds).toBe(60);
  });

  it('puts an add before the first trade after kick-off', () => {
    const trades = background(31, T0 + 50);
    const r = record(trades, { window: { from: T0, to: T0 + 110 }, liquidity: [liquidity('add', T0 + 5)], liquidityCoverage: 'coingecko' });
    const list = detect(r);
    expect(list.events[0]!.type).toBe('kickoff');
    expect(list.events[0]!.ts).toBe(T0 + 5);
    expect(list.events.findIndex((e) => e.type === 'liquidity_add')).toBeGreaterThan(0);
  });

  it('keeps the kick-off for the clip, so the opening line has an event of its own', () => {
    const trades = [
      ...background(300, T0 - 2000),
      ...background(80),
      ...Array.from({ length: 6 }, (_, i) => trade({ ts: T0 + 200 + i * 5, usd: 4000 + i, side: i % 2 ? 'sell' : 'buy' })),
    ];
    const list = detect(record(trades, { window: { from: T0, to: T0 + 230 } }));
    expect(list.selected[0]).toBe('kickoff-1');
    expect(list.selected[list.selected.length - 1]).toBe('full_time-1');
    expect(list.selected.length).toBeLessThanOrEqual(7);
  });
});

describe('big trades', () => {
  it('calls a transaction at most once, even when it holds several large swaps', () => {
    const lead = background(300, T0 - 1000);
    const win = [
      ...background(60),
      trade({ ts: T0 + 200, usd: 5000, sig: 'double' }),
      trade({ ts: T0 + 200, usd: 4000, sig: 'double' }),
      trade({ ts: T0 + 210, usd: 3000, sig: 'single' }),
      trade({ ts: T0 + 220, usd: 20 }),
    ];
    const big = find(record([...lead, ...win], { window: { from: T0, to: T0 + 220 } }), 'big_buy');
    expect(big.map((e) => e.sigs[0])).toEqual(['double', 'single']);
    expect(big[0]!.data.usd).toBe(5000);
  });
});

describe('valuing a liquidity move read from Solana', () => {
  it('prices it from the last block before its second, ignoring flagged trades and stray prints', () => {
    const steady = Array.from({ length: 20 }, (_, i) => trade({ ts: T0 + i, priceUsd: 0.002 }));
    const flagged = trade({ ts: T0 + 20, priceUsd: 5, anomalous: true });
    const stray = trade({ ts: T0 + 21, priceUsd: 0.9 });
    const sameSecond = trade({ ts: T0 + 22, priceUsd: 0.0026 });
    const after = Array.from({ length: 20 }, (_, i) => trade({ ts: T0 + 23 + i, priceUsd: 0.0026 }));
    const price = pricer([...steady, flagged, stray, sameSecond, ...after]);
    expect(price(T0 + 22)).toBe(0.002);
    expect(price(T0 + 23)).toBe(0.0026);
    // Before any trade: the first priced block stands in.
    expect(price(T0 - 5)).toBe(0.002);
  });
});
