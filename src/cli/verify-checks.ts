/**
 * The checks `npm run verify` makes that need no network: they take the clip,
 * its record and what was read from Solana, and say what holds. Kept apart
 * from the command so each one can be tested.
 */
import { checkLine } from '../core/check';
import { buildBars, chartWindow, linesHash } from '../core/clip';
import type { ClipData } from '../core/clip-types';
import { factsFor } from '../core/facts';
import type { Cluster, ReportOnChain } from '../core/report';
import type { EventList, TradeRecord } from '../core/types';

/** The fewest lines the site makes a clip from. */
export const MIN_LINES = 3;

/** One line of verify's output. A note states something that was not, or could not be, checked. */
export interface Finding {
  kind: 'pass' | 'fail' | 'note';
  what: string;
  detail?: string;
}

const result = (ok: boolean, what: string, detail?: string): Finding => ({ kind: ok ? 'pass' : 'fail', what, ...(detail ? { detail } : {}) });

/**
 * How many trades to check besides the commentary's own, from --trades: a
 * whole number of at least 1, or 'all'. Anything else is null, and the
 * command refuses to run rather than check nothing.
 */
export function parseTradeCount(value: string | string[] | undefined, fallback = 5): number | 'all' | null {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') return null;
  if (value === 'all') return 'all';
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** A seed for the trade sample from --seed, or null when it is not a whole number. */
export function parseSeed(value: string | string[] | undefined, fallback: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n >>> 0 : null;
}

/** A small repeatable random number generator: the same seed gives the same sample. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The clip names the same pool and token as the record, and shows the window
 * and the chart that the record gives: both are rebuilt from the record here
 * and have to come out the same.
 */
export function checkClipAgainstRecord(clip: ClipData, record: TradeRecord): Finding {
  const problems: string[] = [];
  if (clip.pool.address !== record.pool.address) problems.push(`clip pool ${clip.pool.address}, record pool ${record.pool.address}`);
  if (clip.token.address !== record.token.address) problems.push(`clip token ${clip.token.address}, record token ${record.token.address}`);
  if (clip.token.symbol !== record.token.symbol) problems.push(`clip symbol ${clip.token.symbol}, record symbol ${record.token.symbol}`);
  if (clip.pool.name !== record.pool.name) problems.push(`clip pool name "${clip.pool.name}", record "${record.pool.name}"`);
  if (clip.pool.dex !== record.pool.dex) problems.push(`clip exchange "${clip.pool.dex}", record "${record.pool.dex}"`);
  if (clip.counterSymbol !== record.counterToken.symbol) problems.push(`clip names the other token "${clip.counterSymbol}", record "${record.counterToken.symbol}"`);
  const window = chartWindow(record);
  if (clip.window.from !== window.from || clip.window.to !== window.to) {
    problems.push(`clip window ${clip.window.from}-${clip.window.to} is not the one the record gives, ${window.from}-${window.to}`);
  }
  const chart = buildBars(record);
  if (clip.barSeconds !== chart.barSeconds || JSON.stringify(clip.bars) !== JSON.stringify(chart.bars)) problems.push('the chart bars differ from the ones the record gives');
  return result(problems.length === 0, 'Clip names the pool, token and window of the record', problems.join('; '));
}

/**
 * Every line is one of the events the detector selected for the clip, with
 * that event's type, time and transactions; no event is used twice; and there
 * are enough lines to be a clip.
 */
export function checkLines(clip: ClipData, list: EventList): Finding {
  const what = `All ${clip.lines.length} commentary lines point at a selected event and its transactions`;
  if (clip.lines.length < MIN_LINES) return result(false, what, `a clip has at least ${MIN_LINES} lines; this one has ${clip.lines.length}`);
  const events = new Map(list.events.map((e) => [e.id, e]));
  const selected = new Set(list.selected);
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const l of clip.lines) {
    const e = events.get(l.eventId);
    if (!e) problems.push(`${l.eventId}: no such event in the list`);
    else if (!selected.has(l.eventId)) problems.push(`${l.eventId}: the detector did not select this event for the clip`);
    else if (seen.has(l.eventId)) problems.push(`${l.eventId}: used by more than one line`);
    else if (e.type !== l.type || e.ts !== l.ts || e.sigs.length !== l.sigs.length || e.sigs.some((s, i) => s !== l.sigs[i])) {
      problems.push(`${l.eventId}: type, time or transactions differ from the event`);
    }
    seen.add(l.eventId);
  }
  if (clip.lines.some((l, i) => i > 0 && l.ts < clip.lines[i - 1]!.ts)) problems.push('the lines are not in the order the events happened');
  return result(problems.length === 0, what, problems.join('; '));
}

/**
 * Every caption passes the number check against the facts of its own event,
 * re-derived from the record. A clip is held to the rules of the detector
 * version it was made with.
 */
export function checkWords(clip: ClipData, list: EventList, symbol: string): Finding {
  const version = list.detector ?? 1;
  const what = `Every caption passes the fact check against its event (version ${version} rules)`;
  if (clip.lines.length === 0) return result(false, what, 'the clip has no lines');
  const events = new Map(list.events.map((e) => [e.id, e]));
  const problems: string[] = [];
  for (const l of clip.lines) {
    const e = events.get(l.eventId);
    if (!e) {
      problems.push(`${l.eventId}: no such event`);
      continue;
    }
    const checked = checkLine(l.caption, factsFor(e, symbol, version));
    if (!checked.ok || checked.problems.length > 0) problems.push(`"${l.caption}": ${checked.problems.join(', ') || 'rejected'}`);
  }
  return result(problems.length === 0, what, problems.join('\n      '));
}

/**
 * The caption hash, recomputed from the captions as served and compared with
 * the clip's own. Clips of detector version 1 were made before captions were
 * hashed and have none; a version 2 clip without one is a failure.
 */
export function checkCaptionHash(clip: ClipData, list: EventList): { finding: Finding; hash: string } {
  const hash = linesHash(clip.lines);
  if (clip.hashes.lines !== undefined) return { hash, finding: result(hash === clip.hashes.lines, 'Caption hash recomputed from the captions matches the clip', hash) };
  if (list.detector === 2) return { hash, finding: result(false, 'Caption hash recomputed from the captions matches the clip', 'this clip should carry a caption hash and has none') };
  return {
    hash,
    finding: {
      kind: 'note',
      what: 'This clip predates caption hashing',
      detail: 'Its captions pass the fact check above, but no hash of them is in the clip or the onchain report, so the report does not show whether the wording was changed later.',
    },
  };
}

export interface ReportExpectation {
  /** The wallet a report must be signed by, and the cluster it must be on. */
  wallet: string;
  cluster: Cluster;
  recordHash: string;
  eventsHash: string;
  /** The recomputed caption hash. */
  linesHash: string;
}

function utcTime(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}

function span(seconds: number): string {
  if (seconds < 120) return `${seconds} seconds`;
  if (seconds < 7200) return `${Math.round(seconds / 60)} minutes`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)} hours`;
  return `${Math.round(seconds / 86400)} days`;
}

/**
 * What the report read from Solana proves. The wallet and the cluster come
 * from `expected`, never from the clip: a clip that names its own signer
 * proves nothing by matching it.
 */
export function checkReport(onchain: ReportOnChain, clip: ClipData, record: TradeRecord, list: EventList, expected: ReportExpectation): Finding[] {
  const out: Finding[] = [];
  const { memo } = onchain;
  const named = clip.report;
  out.push(result(named?.cluster === expected.cluster, `Match report is on Solana ${expected.cluster}`, named?.cluster === expected.cluster ? '' : `the clip points at ${named?.cluster ?? 'no cluster'}`));

  const problems: string[] = [];
  if (memo.signed !== undefined) problems.push('the memo is an author signature, not a match report');
  if (memo.record !== expected.recordHash) problems.push('trade record hash differs');
  if (memo.events !== expected.eventsHash) problems.push('event list hash differs');
  if (memo.pool !== record.pool.address) problems.push('pool differs');
  if (memo.from !== record.window.from || memo.to !== record.window.to) problems.push(`window ${memo.from}-${memo.to} differs from the record's ${record.window.from}-${record.window.to}`);
  out.push(result(problems.length === 0, 'Match report carries the record hash, the event list hash, the pool and the window', problems.join('; ')));

  if (memo.lines !== undefined) out.push(result(memo.lines === expected.linesHash, 'Match report carries the caption hash', memo.lines === expected.linesHash ? memo.lines : `report ${memo.lines}, captions ${expected.linesHash}`));
  else if (list.detector === 2) out.push(result(false, 'Match report carries the caption hash', 'the report has no caption hash'));

  const signed = onchain.signers.includes(expected.wallet) && onchain.memoSigners.includes(expected.wallet);
  const other = named && named.wallet !== expected.wallet ? `; the clip names ${named.wallet}` : '';
  // A clip that names another wallet as its report's signer is wrong about itself, whoever signed.
  out.push(result(signed && !other, `Match report is signed by ${expected.wallet}`, signed ? other.slice(2) : `signed by ${onchain.signers.join(', ') || 'nobody'}${other}`));

  if (onchain.blockTime === null) {
    out.push({ kind: 'note', what: 'The RPC node did not give the report’s block time', detail: 'Open the transaction on an explorer to see when it was written.' });
  } else {
    const after = onchain.blockTime - record.window.to;
    out.push(
      result(
        after >= 0,
        `Match report was written ${utcTime(onchain.blockTime)}, ${after >= 0 ? `${span(after)} after the window closed` : 'before the window closed'}`,
        after >= 0 ? 'The hashes show nothing was changed after that time. They cannot show what happened before it.' : 'a report cannot be older than the trades it covers',
      ),
    );
  }
  return out;
}

export interface TradePick {
  /** Transactions the commentary links to that are trades in the record. All of them are checked. */
  spoken: string[];
  /** More transactions, one drawn at random from each equal stretch of the record, in time order. */
  spread: string[];
  /** Different trade transactions in the record. */
  total: number;
}

/**
 * Which trades to read back from Solana: every one the commentary links to,
 * and `extra` more spread across the record. The draw is random, so which
 * trades get checked cannot be known before the command runs; the seed makes
 * a run repeatable.
 */
export function pickTrades(record: TradeRecord, clip: ClipData, extra: number | 'all', seed: number): TradePick {
  const firstSeen = new Map<string, number>();
  for (const t of record.trades) if (!firstSeen.has(t.sig)) firstSeen.set(t.sig, t.ts);
  const spoken: string[] = [];
  for (const l of clip.lines) for (const s of l.sigs) if (firstSeen.has(s) && !spoken.includes(s)) spoken.push(s);
  const taken = new Set(spoken);
  const rest = [...firstSeen.entries()]
    .filter(([s]) => !taken.has(s))
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))
    .map(([s]) => s);
  if (extra === 'all' || extra >= rest.length) return { spoken, spread: rest, total: firstSeen.size };
  const random = seeded(seed);
  const spread: string[] = [];
  for (let i = 0; i < extra; i++) {
    const start = Math.floor((i * rest.length) / extra);
    const end = Math.floor(((i + 1) * rest.length) / extra);
    spread.push(rest[start + Math.floor(random() * (end - start))]!);
  }
  return { spoken, spread, total: firstSeen.size };
}
