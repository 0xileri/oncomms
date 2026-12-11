import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJson, hashOf } from '../src/core/canonical';
import { detect, select } from '../src/core/detect';
import { normaliseTrade } from '../src/core/record';
import type { LiquidityEvent, Trade, TradeRecord } from '../src/core/types';

const T0 = 1_800_000_000;
const TOKEN = 'TokenMint1111111111111111111111111111111111';
const SOL = 'So11111111111111111111111111111111111111112';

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
    // The current detector. Records with no such field are read with version 1: see "recorded windows".
    detector: 2,
    network: 'solana',
    pool: { address: 'Pool1111', name: 'TEST / SOL', dex: 'pumpswap', createdAt: null },
    token: { address: TOKEN, symbol: 'TEST' },
    counterToken: { address: SOL, symbol: 'SOL' },
    window: { from: Math.min(...ts), to: Math.max(...ts) },
    trades,
    candles: [],
    liquidity: [],
    liquidityCoverage: 'none',
    source: { api: 'geckoterminal-public', fetchedAt: T0, windowShortened: false, candleSeconds: 60 },
    ...extra,
  };
}

/** A steady, balanced background of small trades. */
function background(n: number, start = T0, step = 2): Trade[] {
  return Array.from({ length: n }, (_, i) =>
    trade({ ts: start + i * step, side: i % 2 ? 'sell' : 'buy', usd: 5 + (i % 7), priceUsd: 0.001 }),
  );
}

const types = (r: TradeRecord): string[] => detect(r).events.map((e) => e.type);
const find = (r: TradeRecord, type: string) => detect(r).events.filter((e) => e.type === type);

describe('side normalisation', () => {
  const raw = (from: string, to: string, kind: string) => ({
    id: 'x',
    attributes: {
      block_number: 1,
      block_timestamp: '2026-12-10T12:46:36Z',
      tx_hash: 'sig',
      tx_from_address: 'w',
      kind,
      from_token_address: from,
      to_token_address: to,
      from_token_amount: '30',
      to_token_amount: '0.006',
      price_from_in_usd: '0.0121',
      price_to_in_usd: '60',
      volume_in_usd: '0.37',
    },
  });

  it('reads the side from which way the picked token moved, not from the API kind', () => {
    // The picked token leaves the sender: a sell, whatever `kind` says.
    expect(normaliseTrade(raw(TOKEN, SOL, 'buy'), TOKEN)?.side).toBe('sell');
    expect(normaliseTrade(raw(SOL, TOKEN, 'sell'), TOKEN)?.side).toBe('buy');
  });

  it('takes the amount and price of the picked token', () => {
    const t = normaliseTrade(raw(TOKEN, SOL, 'sell'), TOKEN)!;
    expect(t.tokenAmount).toBe(30);
    expect(t.priceUsd).toBe(0.0121);
    expect(t.ts).toBe(Math.floor(Date.parse('2026-12-10T12:46:36Z') / 1000));
  });

  it('drops a trade that does not involve the picked token', () => {
    expect(normaliseTrade(raw(SOL, 'Other', 'buy'), TOKEN)).toBeNull();
  });

  it('drops a trade with no price, which would make every move measured from it NaN or Infinity', () => {
    for (const price of ['0', '', '-1', 'abc']) {
      const r = raw(TOKEN, SOL, 'sell');
      r.attributes.price_from_in_usd = price;
      expect(normaliseTrade(r, TOKEN), `price "${price}"`).toBeNull();
    }
    const negative = raw(TOKEN, SOL, 'sell');
    negative.attributes.volume_in_usd = '-5';
    expect(normaliseTrade(negative, TOKEN)).toBeNull();
    expect(normaliseTrade(raw(TOKEN, SOL, 'sell'), TOKEN)).not.toBeNull();
  });
});

describe('events', () => {
  it('always opens with kick-off and closes with full time', () => {
    const list = detect(record(background(50)));
    expect(list.events[0]!.type).toBe('kickoff');
    expect(list.events[list.events.length - 1]!.type).toBe('full_time');
    expect(list.selected[list.selected.length - 1]).toBe('full_time-1');
  });

  it('counts buyers and sellers as unique wallets', () => {
    const trades = [
      ...Array.from({ length: 30 }, (_, i) => trade({ ts: T0 + i, side: 'buy', wallet: `b${i}` })),
      trade({ ts: T0 + 40, side: 'sell', wallet: 's1' }),
      trade({ ts: T0 + 41, side: 'sell', wallet: 's1' }),
    ];
    const crowd = find(record(trades), 'crowd')[0]!;
    expect(crowd.data).toMatchObject({ buyers: 30, sellers: 1, buys: 30, sells: 2, trades: 32 });
  });

  it('finds one wallet making most of the trades', () => {
    const trades = [
      ...background(10),
      ...Array.from({ length: 40 }, (_, i) => trade({ ts: T0 + 100 + i, wallet: 'BUSY', side: i % 2 ? 'sell' : 'buy' })),
    ];
    const e = find(record(trades), 'dominant_wallet')[0]!;
    expect(e.data).toMatchObject({ wallet: 'BUSY', trades: 40, totalTrades: 50, sharePct: 80, buys: 20, sells: 20 });
    expect(e.sigs.length).toBe(5);
  });

  it('does not call a wallet dominant below a quarter of the trades', () => {
    const trades = [...background(100), ...Array.from({ length: 12 }, (_, i) => trade({ ts: T0 + 300 + i, wallet: 'MINOR' }))];
    expect(types(record(trades))).not.toContain('dominant_wallet');
  });

  it('calls a trade big only above the p99 of the record, lead-in included', () => {
    const lead = background(300, T0 - 1000);
    const win = [...background(60), trade({ ts: T0 + 200, usd: 5000, side: 'buy', wallet: 'WHALE' }), trade({ ts: T0 + 201, usd: 20 })];
    const r = record([...lead, ...win], { window: { from: T0, to: T0 + 201 } });
    const big = find(r, 'big_buy');
    expect(big.length).toBe(1);
    expect(big[0]!.data).toMatchObject({ usd: 5000, wallet: 'WHALE', aboveP99: true });
    expect(find(r, 'big_sell').length).toBe(0);
  });

  it('never calls a flagged trade a big trade, but still counts it', () => {
    const lead = background(300, T0 - 1000);
    const win = [...background(60), trade({ ts: T0 + 200, usd: 999999, anomalous: true })];
    const r = record([...lead, ...win], { window: { from: T0, to: T0 + 200 } });
    expect(find(r, 'big_buy').length).toBe(0);
    expect(find(r, 'crowd')[0]!.data.flaggedTrades).toBe(1);
  });

  it('never calls the two legs of a round-trip transaction a big buy and a big sell', () => {
    const lead = background(300, T0 - 1000);
    const win = [
      ...background(60),
      trade({ ts: T0 + 200, usd: 5000, side: 'buy', wallet: 'ARB', sig: 'roundtrip' }),
      trade({ ts: T0 + 200, usd: 4990, side: 'sell', wallet: 'ARB', sig: 'roundtrip' }),
      trade({ ts: T0 + 201, usd: 20 }),
    ];
    const r = record([...lead, ...win], { window: { from: T0, to: T0 + 201 } });
    expect(find(r, 'big_buy').length).toBe(0);
    expect(find(r, 'big_sell').length).toBe(0);
  });

  it('falls back to the largest trades when the record is too thin for a percentile', () => {
    const r = record([...background(40), trade({ ts: T0 + 100, usd: 900 })]);
    const big = find(r, 'big_buy');
    expect(big.find((e) => e.data.usd === 900)!.data).toMatchObject({ aboveP99: false });
    expect(big.length).toBe(3);
  });

  it('finds the high, the low and the comeback', () => {
    const trades = [
      ...background(20),
      trade({ ts: T0 + 100, priceUsd: 0.0005, side: 'sell' }),
      trade({ ts: T0 + 160, priceUsd: 0.0009, side: 'buy' }),
      trade({ ts: T0 + 220, priceUsd: 0.002, side: 'buy' }),
      trade({ ts: T0 + 230, priceUsd: 0.0015, side: 'sell' }),
    ];
    const r = record(trades);
    expect(find(r, 'new_low')[0]!.data).toMatchObject({ priceUsd: 0.0005, pctFromKickoff: -50 });
    expect(find(r, 'new_high')[0]!.data).toMatchObject({ priceUsd: 0.002, pctFromKickoff: 100 });
    expect(find(r, 'comeback')[0]!.data).toMatchObject({ pctFromLow: 300, seconds: 120 });
    expect(find(r, 'full_time')[0]!.data.pctFromKickoff).toBe(50);
  });

  it('does not call a single stray price print a low, a high or a comeback', () => {
    const trades = [...background(30), trade({ ts: T0 + 70, priceUsd: 0.00000001, side: 'sell' }), ...background(30, T0 + 80)];
    const t = types(record(trades));
    expect(t).not.toContain('new_low');
    expect(t).not.toContain('comeback');
  });

  it('does call a low that the trades around it confirm', () => {
    const crash = Array.from({ length: 12 }, (_, i) => trade({ ts: T0 + 70 + i, priceUsd: 0.0001, side: 'sell' }));
    const r = record([...background(30), ...crash]);
    expect(find(r, 'new_low')[0]!.data.pctFromKickoff).toBe(-90);
  });

  it('calls trading that stops for good, but only on settled history', () => {
    const trades = background(40);
    const end = T0 + 78 + 600;
    const settled = record(trades, { window: { from: T0, to: end }, source: { api: 'coingecko-pro', fetchedAt: end + 3600, windowShortened: false, candleSeconds: 60 } });
    const e = find(settled, 'quiet')[0]!;
    expect(e.data).toMatchObject({ seconds: 600, untilWindowEnd: true });
    const live = record(trades, { window: { from: T0, to: end }, source: { api: 'coingecko-pro', fetchedAt: end, windowShortened: false, candleSeconds: 60 } });
    expect(types(live)).not.toContain('quiet');
  });

  it('finds the longest run of sells', () => {
    const trades = [...background(10), ...Array.from({ length: 12 }, (_, i) => trade({ ts: T0 + 50 + i, side: 'sell', usd: 100 })), ...background(4, T0 + 80)];
    const e = find(record(trades), 'sell_run')[0]!;
    // The background ends on a sell, so the run is 13 long.
    expect(e.data.count).toBe(13);
    expect(types(record(trades))).not.toContain('buy_run');
  });

  it('finds a flip from buying to selling', () => {
    const trades = [
      ...Array.from({ length: 20 }, (_, i) => trade({ ts: T0 + i, side: 'buy', usd: 50 })),
      ...Array.from({ length: 20 }, (_, i) => trade({ ts: T0 + 30 + i, side: 'sell', usd: 50 })),
    ];
    const e = find(record(trades), 'pressure_flip')[0]!;
    expect(e.data).toMatchObject({ from: 'buying', to: 'selling', buyPctBefore: 100, buyPctAfter: 0 });
    expect(e.ts).toBe(T0 + 30);
  });

  it('reports liquidity removals with their source, timed to the second', () => {
    const pull: LiquidityEvent = { sig: 'pullsig', ts: T0 + 77, wallet: 'LP', kind: 'remove', usd: 40000, source: 'coingecko' };
    const r = record(background(60), { liquidity: [pull], liquidityCoverage: 'coingecko' });
    const e = find(r, 'liquidity_remove')[0]!;
    expect(e.ts).toBe(T0 + 77);
    expect(e.sigs).toEqual(['pullsig']);
    expect(e.data).toMatchObject({ usd: 40000, wallet: 'LP', source: 'coingecko' });
    // A pull is the biggest moment of this match, so it must be kept.
    expect(detect(r).selected).toContain(e.id);
  });

  it('finds a quiet period', () => {
    const trades = [...background(20), ...background(20, T0 + 400)];
    const e = find(record(trades), 'quiet')[0]!;
    expect(e.data).toMatchObject({ seconds: 400 - 38, untilWindowEnd: false });
  });

  it('ignores lead-in trades for everything except baselines', () => {
    const lead = Array.from({ length: 50 }, (_, i) => trade({ ts: T0 - 500 + i, wallet: 'LEADIN', priceUsd: 0.5 }));
    const r = record([...lead, ...background(30)], { window: { from: T0, to: T0 + 58 } });
    const list = detect(r);
    expect(list.events.some((e) => e.type === 'dominant_wallet')).toBe(false);
    expect(list.events.find((e) => e.type === 'kickoff')!.data.priceUsd).toBe(0.001);
    expect(list.events.find((e) => e.type === 'crowd')!.data.trades).toBe(30);
  });

  it('returns an empty list for a window with no trades', () => {
    const r = record(background(5), { window: { from: T0 + 1000, to: T0 + 2000 } });
    expect(detect(r).events).toEqual([]);
    expect(detect(r).selected).toEqual([]);
  });
});

describe('selection', () => {
  it('keeps at most the asked number of lines, in time order, two per type at most', () => {
    const trades = [
      ...background(300, T0 - 2000),
      ...background(80),
      ...Array.from({ length: 6 }, (_, i) => trade({ ts: T0 + 200 + i * 5, usd: 4000 + i, side: i % 2 ? 'sell' : 'buy' })),
    ];
    const list = detect(record(trades, { window: { from: T0, to: T0 + 230 } }), { lines: 5 });
    expect(list.selected.length).toBe(5);
    const chosen = list.events.filter((e) => list.selected.includes(e.id));
    expect(chosen.map((e) => e.ts)).toEqual([...chosen.map((e) => e.ts)].sort((a, b) => a - b));
    const perType = new Map<string, number>();
    for (const e of chosen) perType.set(e.type, (perType.get(e.type) ?? 0) + 1);
    expect(Math.max(...perType.values())).toBeLessThanOrEqual(2);
  });

  it('always keeps the highest-scored event', () => {
    const list = detect(record(background(60), {
      liquidity: [{ sig: 'p', ts: T0 + 10, wallet: 'LP', kind: 'remove', usd: 1e6, source: 'coingecko' }],
    }));
    const top = [...list.events].sort((a, b) => b.score - a.score)[0]!;
    expect(select(list.events, 2)).toContain(top.id);
  });
});

describe('determinism', () => {
  it('gives a byte-identical list for the same record, whatever order the trades arrive in', () => {
    const trades = [...background(300, T0 - 1000), ...background(120), trade({ ts: T0 + 300, usd: 7000 })];
    const r = record(trades, { window: { from: T0, to: T0 + 300 } });
    const shuffled = { ...r, trades: [...r.trades].reverse() };
    const a = canonicalJson(detect(r).events);
    expect(canonicalJson(detect(r).events)).toBe(a);
    expect(canonicalJson(detect(shuffled).events)).toBe(a);
  });

  it('canonical JSON ignores key order', () => {
    expect(hashOf({ a: 1, b: [2, { d: 4, c: 3 }] })).toBe(hashOf({ b: [2, { c: 3, d: 4 }], a: 1 }));
  });
});

describe('recorded windows', () => {
  const files = (() => {
    try {
      return readdirSync('records').filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
  })();

  it.each(files)('%s gives the stored event list, byte for byte', (file) => {
    const rec = JSON.parse(readFileSync(`records/${file}`, 'utf8')) as TradeRecord;
    const stored = JSON.parse(readFileSync(`events/${file.replace(/\.json$/, '.events.json')}`, 'utf8'));
    const fresh = detect(rec);
    expect(fresh.recordHash).toBe(stored.recordHash);
    expect(canonicalJson(fresh)).toBe(canonicalJson(stored));
  });
});
