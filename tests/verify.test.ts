import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkCaptionHash, checkClipAgainstRecord, checkLines, checkReport, checkWords, parseSeed, parseTradeCount, pickTrades } from '../src/cli/verify-checks';
import { hashOf } from '../src/core/canonical';
import { linesHash } from '../src/core/clip';
import type { ClipData } from '../src/core/clip-types';
import { detect } from '../src/core/detect';
import { ONCOMMS_CLUSTER, ONCOMMS_WALLET, amountChecks, memoFor, type ReportOnChain } from '../src/core/report';
import type { EventList, TradeRecord } from '../src/core/types';

const samples = readdirSync('samples');
const load = (name: string): { clip: ClipData; record: TradeRecord; list: EventList } => {
  const clip = JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as ClipData;
  const record = JSON.parse(readFileSync(`records/${name}.json`, 'utf8')) as TradeRecord;
  return { clip, record, list: detect(record) };
};
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The report as Solana would return it for a clip, written a minute after the window. */
function onchainFor(clip: ClipData, record: TradeRecord, more: Partial<ReportOnChain> = {}): ReportOnChain {
  return { memo: memoFor(clip, record.window), signers: [ONCOMMS_WALLET], memoSigners: [ONCOMMS_WALLET], slot: 1, blockTime: record.window.to + 60, ...more };
}
const expectation = (clip: ClipData, record: TradeRecord, list: EventList) => ({
  wallet: ONCOMMS_WALLET,
  cluster: ONCOMMS_CLUSTER,
  recordHash: hashOf(record),
  eventsHash: hashOf(list),
  linesHash: linesHash(clip.lines),
});
const kinds = (findings: { kind: string }[]): string[] => findings.map((f) => f.kind);

describe('verify: the shipped samples still pass every offline check', () => {
  it.each(samples)('%s', (name) => {
    const { clip, record, list } = load(name);
    expect(hashOf(record)).toBe(clip.hashes.record);
    expect(hashOf(list)).toBe(clip.hashes.events);
    expect(checkClipAgainstRecord(clip, record).kind).toBe('pass');
    expect(checkLines(clip, list).kind).toBe('pass');
    expect(checkWords(clip, list, record.token.symbol)).toMatchObject({ kind: 'pass' });
    // Made before captions were hashed: said plainly, and not a failure.
    expect(checkCaptionHash(clip, list).finding.kind).toBe('note');
    expect(clip.report?.wallet).toBe(ONCOMMS_WALLET);
    expect(kinds(checkReport(onchainFor(clip, record), clip, record, list, expectation(clip, record, list)))).toEqual(['pass', 'pass', 'pass', 'pass']);
  });
});

describe('verify: the words', () => {
  const { clip, record, list } = load(samples[0]!);

  it('fails a caption whose number is not in its event', () => {
    const changed = copy(clip);
    const line = changed.lines.find((l) => /\d/.test(l.caption))!;
    line.caption = line.caption.replace(/\d[\d,.]*/, '987,654,321');
    const found = checkWords(changed, list, record.token.symbol);
    expect(found.kind).toBe('fail');
    expect(found.detail).toContain('987,654,321');
  });

  it('fails a clip with no lines, or too few, instead of passing an empty check', () => {
    const empty = { ...copy(clip), lines: [] };
    expect(checkLines(empty, list).kind).toBe('fail');
    expect(checkWords(empty, list, record.token.symbol).kind).toBe('fail');
    expect(checkLines({ ...copy(clip), lines: clip.lines.slice(0, 2) }, list).kind).toBe('fail');
  });

  it('fails a line on an event the detector did not select, a repeated event, and changed transactions', () => {
    const unselected = list.events.find((e) => !list.selected.includes(e.id))!;
    const swapped = copy(clip);
    swapped.lines[1] = { ...swapped.lines[1]!, eventId: unselected.id, type: unselected.type, ts: unselected.ts, sigs: unselected.sigs };
    expect(checkLines(swapped, list)).toMatchObject({ kind: 'fail' });
    expect(checkLines(swapped, list).detail).toContain('did not select');

    const twice = copy(clip);
    twice.lines[1] = copy(twice.lines[0]!);
    expect(checkLines(twice, list).detail).toContain('more than one line');

    const other = copy(clip);
    other.lines[0]!.sigs = ['not-the-transaction'];
    expect(checkLines(other, list).kind).toBe('fail');
  });

  it('fails a clip that names another pool or a window outside the record', () => {
    expect(checkClipAgainstRecord({ ...clip, pool: { ...clip.pool, address: 'another' } }, record).kind).toBe('fail');
    expect(checkClipAgainstRecord({ ...clip, window: { from: record.window.from - 10, to: record.window.to } }, record).kind).toBe('fail');
    // What the page shows besides the lines is rebuilt from the record too.
    expect(checkClipAgainstRecord({ ...clip, window: { from: clip.window.from + 100, to: clip.window.to } }, record).kind).toBe('fail');
    expect(checkClipAgainstRecord({ ...clip, pool: { ...clip.pool, name: 'BONK / USDC' } }, record).kind).toBe('fail');
    expect(checkClipAgainstRecord({ ...clip, pool: { ...clip.pool, dex: 'another' } }, record).kind).toBe('fail');
    expect(checkClipAgainstRecord({ ...clip, counterSymbol: 'USDC' }, record).kind).toBe('fail');
    expect(checkClipAgainstRecord({ ...clip, bars: clip.bars.map((b) => ({ ...b, c: b.c * 100 })) }, record).kind).toBe('fail');
    expect(checkLines({ ...clip, lines: [...clip.lines].reverse() }, list).kind).toBe('fail');
  });
});

describe('verify: the caption hash', () => {
  const { clip, record, list } = load(samples[0]!);
  // The same clip as a version 2 clip would carry it.
  const v2List = { ...list, detector: 2 as const };
  const v2Clip = { ...copy(clip), detector: 2 as const, hashes: { record: clip.hashes.record, events: hashOf(v2List), lines: linesHash(clip.lines) } };

  it('passes when the captions are the hashed ones and fails after a caption is edited', () => {
    expect(checkCaptionHash(v2Clip, v2List).finding.kind).toBe('pass');
    const edited = copy(v2Clip);
    edited.lines[0]!.caption += '!';
    expect(checkCaptionHash(edited, v2List).finding.kind).toBe('fail');
  });

  it('fails a version 2 clip whose caption hash was taken out', () => {
    const stripped: ClipData = { ...copy(v2Clip), hashes: { record: v2Clip.hashes.record, events: v2Clip.hashes.events } };
    expect(checkCaptionHash(stripped, v2List).finding.kind).toBe('fail');
    // And the report must carry it too.
    const found = checkReport(onchainFor(clip, record), stripped, record, v2List, expectation(stripped, record, v2List));
    expect(found.some((f) => f.kind === 'fail' && f.what.includes('caption hash'))).toBe(true);
  });

  it('puts the caption hash in the memo of a clip that has one, and compares it', () => {
    const memo = memoFor(v2Clip, record.window);
    expect(memo.lines).toBe(v2Clip.hashes.lines);
    expect(JSON.stringify(memo).length).toBeLessThan(400);
    expect(memoFor(clip, record.window)).not.toHaveProperty('lines');
    const good = checkReport(onchainFor(v2Clip, record), v2Clip, record, v2List, expectation(v2Clip, record, v2List));
    expect(kinds(good)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass']);
    const edited = copy(v2Clip);
    edited.lines[0]!.caption += '!';
    const bad = checkReport(onchainFor(v2Clip, record), edited, record, v2List, expectation(edited, record, v2List));
    expect(bad.some((f) => f.kind === 'fail' && f.what.includes('caption hash'))).toBe(true);
  });
});

describe('verify: the report', () => {
  const { clip, record, list } = load(samples[0]!);
  const expected = expectation(clip, record, list);
  const other = 'So11111111111111111111111111111111111111112';

  it('fails a report signed by another wallet, even when the clip names that wallet', () => {
    const forged = { ...copy(clip), report: { ...clip.report!, wallet: other } };
    const found = checkReport(onchainFor(clip, record, { signers: [other], memoSigners: [other] }), forged, record, list, expected);
    expect(found.find((f) => f.what.includes('signed by'))?.kind).toBe('fail');
  });

  it('passes that same report only when the other wallet is named on the command line', () => {
    const own = { ...copy(clip), report: { ...clip.report!, wallet: other } };
    const found = checkReport(onchainFor(clip, record, { signers: [other], memoSigners: [other] }), own, record, list, { ...expected, wallet: other });
    expect(kinds(found)).toEqual(['pass', 'pass', 'pass', 'pass']);
  });

  it('fails a clip whose report is on another cluster', () => {
    const devnet = { ...copy(clip), report: { ...clip.report!, cluster: 'devnet' as const } };
    expect(checkReport(onchainFor(clip, record), devnet, record, list, expected)[0]!.kind).toBe('fail');
  });

  it('fails a report with other hashes, another window, or an author memo in its place', () => {
    const at = (memo: Partial<ReportOnChain['memo']>) => checkReport(onchainFor(clip, record, { memo: { ...memoFor(clip, record.window), ...memo } }), clip, record, list, expected)[1]!.kind;
    expect(at({ record: 'x' })).toBe('fail');
    expect(at({ events: 'x' })).toBe('fail');
    expect(at({ to: record.window.to + 1 })).toBe('fail');
    expect(at({ signed: 'author' })).toBe('fail');
  });

  it('shows when the report was written, and fails one dated before the window closed', () => {
    const late = checkReport(onchainFor(clip, record, { blockTime: record.window.to + 3 * 86400 }), clip, record, list, expected).at(-1)!;
    expect(late.kind).toBe('pass');
    expect(late.what).toContain('3 days after the window closed');
    expect(checkReport(onchainFor(clip, record, { blockTime: record.window.to - 5 }), clip, record, list, expected).at(-1)!.kind).toBe('fail');
    expect(checkReport(onchainFor(clip, record, { blockTime: null }), clip, record, list, expected).at(-1)!.kind).toBe('note');
  });
});

describe('verify: a trade’s amount against the chain', () => {
  const ok = (moved: number, trades: { side: 'buy' | 'sell'; tokenAmount: number }[]) => Object.fromEntries(amountChecks(moved, trades, 'the pool').map((c) => [c.name, c.ok]));

  it('passes a real transaction that buys and sells in one go, where the fees are a large share of the small net', () => {
    // Clip mmxi50oaca1d0, transaction 4GAoYZDg…: the pool's balance fell by 26376.738 and the record nets to 25015.287.
    const trades = [
      { side: 'buy' as const, tokenAmount: 2714733.194 },
      { side: 'sell' as const, tokenAmount: 2689717.907 },
    ];
    expect(ok(26376.738216996193, trades)).toEqual({ direction: true, amount: true });
    // Still held to a thousandth of what moved: 5,404 tokens here.
    expect(ok(25015.287 + 5300, trades).amount).toBe(true);
    expect(ok(25015.287 + 5500, trades).amount).toBe(false);
    expect(ok(-26376.738, trades)).toEqual({ direction: false, amount: false });
  });

  it('holds a transaction with one trade to a thousandth of that trade, as before', () => {
    const buy = [{ side: 'buy' as const, tokenAmount: 1000 }];
    expect(ok(1000.9, buy)).toEqual({ direction: true, amount: true });
    expect(ok(999.1, buy)).toEqual({ direction: true, amount: true });
    expect(ok(1001.1, buy).amount).toBe(false);
    expect(ok(998.9, buy).amount).toBe(false);
    expect(ok(-1000, buy)).toEqual({ direction: false, amount: false });
    expect(ok(0, buy)).toEqual({ direction: false, amount: false });
    const sell = [{ side: 'sell' as const, tokenAmount: 1000 }];
    expect(ok(-1000.5, sell)).toEqual({ direction: true, amount: true });
    expect(ok(1000, sell)).toEqual({ direction: false, amount: false });
  });

  it('does not let a round trip hide a trade that never happened', () => {
    const trades = [
      { side: 'buy' as const, tokenAmount: 1000 },
      { side: 'sell' as const, tokenAmount: 1000 },
    ];
    expect(ok(0, trades)).toEqual({ direction: true, amount: true });
    expect(ok(1.9, trades)).toEqual({ direction: true, amount: true });
    expect(ok(2.1, trades).amount).toBe(false);
    expect(ok(1000, trades).amount).toBe(false);
  });
});

describe('verify: which trades are read back', () => {
  const { clip, record } = load(samples[0]!);
  const inRecord = new Set(record.trades.map((t) => t.sig));
  const spokenSigs = [...new Set(clip.lines.flatMap((l) => l.sigs))].filter((s) => inRecord.has(s));

  it('refuses a trade count that would check nothing', () => {
    expect(parseTradeCount(undefined)).toBe(5);
    expect(parseTradeCount('10')).toBe(10);
    expect(parseTradeCount('all')).toBe('all');
    for (const bad of ['0', 'abc', 'true', '-3', '2.5', '']) expect(parseTradeCount(bad)).toBeNull();
    expect(parseSeed('7', 1)).toBe(7);
    expect(parseSeed('x', 1)).toBeNull();
  });

  it('checks every trade the commentary links to, however small the sample', () => {
    const pick = pickTrades(record, clip, 1, 1);
    expect(pick.spoken).toEqual(spokenSigs);
    expect(pick.spread).toHaveLength(1);
    expect(pick.total).toBe(inRecord.size);
  });

  it('adds trades from every stretch of the record, none of them the commentary’s own', () => {
    const pick = pickTrades(record, clip, 5, 42);
    expect(pick.spread).toHaveLength(5);
    expect(new Set(pick.spread).size).toBe(5);
    for (const s of pick.spread) expect(spokenSigs).not.toContain(s);
    const time = (sig: string): number => record.trades.find((t) => t.sig === sig)!.ts;
    const times = pick.spread.map(time);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // One from the first fifth and one from the last fifth of the record.
    const all = [...new Set(record.trades.map((t) => t.sig))].map(time).sort((a, b) => a - b);
    expect(times[0]!).toBeLessThanOrEqual(all[Math.floor(all.length / 5)]!);
    expect(times[4]!).toBeGreaterThanOrEqual(all[Math.floor((all.length * 4) / 5) - 8]!);
  });

  it('draws the same sample for the same seed and a different one for another', () => {
    expect(pickTrades(record, clip, 5, 42).spread).toEqual(pickTrades(record, clip, 5, 42).spread);
    expect(pickTrades(record, clip, 5, 42).spread).not.toEqual(pickTrades(record, clip, 5, 43).spread);
  });

  it('takes every trade when asked for all', () => {
    const pick = pickTrades(record, clip, 'all', 1);
    expect(pick.spoken.length + pick.spread.length).toBe(inRecord.size);
  });
});
