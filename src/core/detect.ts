import { canonicalJson, dp, hashOf, sig } from './canonical';
import { detectV1 } from './detect-v1';
import { cmp, middleTrade, sortTrades, toBlocks, withoutPriceOutliers, type Block } from './order';
import type { EventList, EventType, MatchEvent, Trade, TradeRecord } from './types';

export { withoutPriceOutliers } from './order';

/**
 * The detector version new records are made for. A record says which version
 * reads it (`record.detector`); a record with no such field was made before
 * versions existed and is read with version 1, so its event list and hash
 * come out exactly as they did when its match report was written.
 */
export const DETECTOR_VERSION = 2;

export interface DetectOptions {
  /** How many events the clip keeps. */
  lines?: number;
  /** Detector version. Defaults to the one the record names, or 1 when it names none. */
  version?: 1 | 2;
}

/** Fixed order for events that share a timestamp. */
const TYPE_ORDER: EventType[] = [
  'kickoff',
  'crowd',
  'dominant_wallet',
  'liquidity_add',
  'liquidity_remove',
  'lp_burn',
  'big_buy',
  'big_sell',
  'buy_run',
  'sell_run',
  'pressure_flip',
  'new_high',
  'new_low',
  'comeback',
  'quiet',
  'full_time',
];

const MIN_TRADES_FOR_PERCENTILE = 200;
const BIG_TRADES_PER_SIDE = 3;
const BIG_TIMES_MEDIAN = 5;
const MIN_RUN = 8;
const FLIP_BLOCK = 20;
const MIN_LIQUIDITY_USD = 100;
const MIN_LIQUIDITY_SHARE = 0.0025;

type Draft = Omit<MatchEvent, 'id'>;

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** Nearest-rank percentile of an ascending-sorted array. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[clamp(rank, 1, sorted.length) - 1]!;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Which detector version reads this record. */
export function detectorVersionOf(record: TradeRecord): 1 | 2 {
  return record.detector === 2 ? 2 : 1;
}

/**
 * Turn a trade record into an ordered list of match events.
 * Pure and deterministic: the same record always gives the same list.
 */
export function detect(record: TradeRecord, opts: DetectOptions = {}): EventList {
  const lines = opts.lines ?? 7;
  const version = opts.version ?? detectorVersionOf(record);
  return version === 1 ? detectV1(record, lines) : detectV2(record, lines);
}

/** buy or sell when every trade in the block is on that side, null when it holds both. */
function sideOf(b: Block): 'buy' | 'sell' | null {
  const side = b.trades[0]!.side;
  return b.trades.every((t) => t.side === side) ? side : null;
}

/**
 * Version 2.
 *
 * The order of trades inside a block is not known (see order.ts), so nothing
 * stated here depends on it:
 * - the opening and closing prices are the middle price of the first and the
 *   last priced block;
 * - a run is a stretch of blocks that each hold only buys, or only sells. A
 *   block holding both ends the run and belongs to none, so the count is a
 *   run that is certain, never one that some order inside a block might give;
 * - the flow is compared between groups of whole blocks;
 * - a comeback's peak is in a later second than its low.
 * Where an event links one trade out of a block (the first trade, a run's
 * ends), any trade of that block is a true link; the lowest id is taken.
 */
function detectV2(record: TradeRecord, lines: number): EventList {
  const { from, to } = record.window;
  const all = sortTrades(record.trades);
  const win = all.filter((t) => t.ts >= from && t.ts <= to);
  const drafts: Draft[] = [];

  if (win.length > 0) {
    const clean = win.filter((t) => !t.anomalous);
    const confirmed = withoutPriceOutliers(clean);
    const priced = confirmed.length > 0 ? confirmed : clean.length > 0 ? clean : win;
    const pricedBlocks = toBlocks(priced);
    const opening = middleTrade(pricedBlocks[0]!.trades);
    const closing = middleTrade(pricedBlocks[pricedBlocks.length - 1]!.trades);
    const blocks = toBlocks(win);
    const first = win[0]!;
    const last = win[win.length - 1]!;
    const kickoffPrice = opening.priceUsd;
    const volumeUsd = win.reduce((s, t) => s + t.usd, 0);
    const pctFromKickoff = (price: number): number => dp((price / kickoffPrice - 1) * 100, 1);

    // Liquidity moves and LP burns can fall before the first trade or after
    // the last one. Kick-off and full time are stretched to cover them, so the
    // list still opens with kick-off and closes with full time.
    const inWindow = record.liquidity.filter((e) => e.ts >= from && e.ts <= to);

    // The crowd: who is buying and who is selling.
    const buys = win.filter((t) => t.side === 'buy');
    const sells = win.filter((t) => t.side === 'sell');
    const buyers = new Set(buys.map((t) => t.wallet));
    const sellers = new Set(sells.map((t) => t.wallet));
    if (win.length >= 10) {
      const imbalance = Math.abs(buyers.size - sellers.size) / Math.max(1, buyers.size + sellers.size);
      drafts.push({
        type: 'crowd',
        ts: first.ts,
        sigs: [],
        data: {
          buyers: buyers.size,
          sellers: sellers.size,
          buys: buys.length,
          sells: sells.length,
          trades: win.length,
          buyUsd: dp(buys.reduce((s, t) => s + t.usd, 0)),
          sellUsd: dp(sells.reduce((s, t) => s + t.usd, 0)),
          flaggedTrades: win.length - clean.length,
        },
        score: dp(45 + 40 * imbalance, 1),
      });
    }

    // One wallet making a large share of the trades.
    const byWallet = new Map<string, Trade[]>();
    for (const t of win) {
      const list = byWallet.get(t.wallet);
      if (list) list.push(t);
      else byWallet.set(t.wallet, [t]);
    }
    const top = [...byWallet.entries()].sort((a, b) => b[1].length - a[1].length || cmp(a[0], b[0]))[0];
    if (top) {
      const [wallet, list] = top;
      const share = list.length / win.length;
      if (list.length >= 10 && share >= 0.25) {
        drafts.push({
          type: 'dominant_wallet',
          ts: list[0]!.ts,
          sigs: list.slice(0, 5).map((t) => t.sig),
          data: {
            wallet,
            trades: list.length,
            totalTrades: win.length,
            sharePct: dp(share * 100, 1),
            buys: list.filter((t) => t.side === 'buy').length,
            sells: list.filter((t) => t.side === 'sell').length,
            usd: dp(list.reduce((s, t) => s + t.usd, 0)),
          },
          score: dp(50 + 50 * share, 1),
        });
      }
    }

    // Big buys and big sells, against a baseline that includes the lead-in.
    const baseline = all.filter((t) => !t.anomalous).map((t) => t.usd).sort((a, b) => a - b);
    const byPercentile = baseline.length >= MIN_TRADES_FOR_PERCENTILE;
    // The bar: above the p99 and well clear of an ordinary trade, so a pool
    // of same-sized trades has no "big" ones.
    const threshold = byPercentile ? Math.max(percentile(baseline, 99), BIG_TIMES_MEDIAN * median(baseline)) : 0;
    const maxUsd = clean.reduce((m, t) => Math.max(m, t.usd), 0);
    const bySize = (a: Trade, b: Trade): number => b.usd - a.usd || a.ts - b.ts || cmp(a.id, b.id);
    // A transaction that both buys and sells is a round trip, not a big buy
    // followed by a big sell. It is never called as either.
    const sidesBySig = new Map<string, Set<string>>();
    for (const t of win) {
      const set = sidesBySig.get(t.sig);
      if (set) set.add(t.side);
      else sidesBySig.set(t.sig, new Set([t.side]));
    }
    const oneWay = clean.filter((t) => sidesBySig.get(t.sig)!.size === 1);
    for (const side of ['buy', 'sell'] as const) {
      const pool = oneWay.filter((t) => t.side === side && (!byPercentile || t.usd > threshold)).sort(bySize);
      // One event per transaction: when a transaction holds several swaps,
      // only its largest can be called, so no two lines share a transaction.
      const taken = new Set<string>();
      const picked: Trade[] = [];
      for (const t of pool) {
        if (picked.length >= BIG_TRADES_PER_SIDE) break;
        if (taken.has(t.sig)) continue;
        taken.add(t.sig);
        picked.push(t);
      }
      for (const t of picked) {
        drafts.push({
          type: side === 'buy' ? 'big_buy' : 'big_sell',
          ts: t.ts,
          sigs: [t.sig],
          data: {
            usd: dp(t.usd),
            tokenAmount: sig(t.tokenAmount, 6),
            priceUsd: sig(t.priceUsd, 6),
            wallet: t.wallet,
            aboveP99: byPercentile,
            thresholdUsd: dp(threshold),
          },
          // Scored by how far it clears the bar, so a trade just over the
          // line is a minor moment and one several times over is a major one.
          score: byPercentile
            ? dp(40 + Math.min(40, 20 * Math.log2(t.usd / threshold)), 1)
            : dp(25 + 25 * (maxUsd > 0 ? t.usd / maxUsd : 0), 1),
        });
      }
    }

    // New high and new low of the window, read from trades so each has a transaction.
    let hi = priced[0]!;
    let lo = priced[0]!;
    for (const t of priced) {
      if (t.priceUsd > hi.priceUsd) hi = t;
      if (t.priceUsd < lo.priceUsd) lo = t;
    }
    const hiPct = pctFromKickoff(hi.priceUsd);
    const loPct = pctFromKickoff(lo.priceUsd);
    if (hiPct >= 5) {
      drafts.push({
        type: 'new_high',
        ts: hi.ts,
        sigs: [hi.sig],
        data: { priceUsd: sig(hi.priceUsd, 6), pctFromKickoff: hiPct },
        score: dp(30 + Math.min(50, hiPct), 1),
      });
    }
    if (loPct <= -5) {
      drafts.push({
        type: 'new_low',
        ts: lo.ts,
        sigs: [lo.sig],
        data: { priceUsd: sig(lo.priceUsd, 6), pctFromKickoff: loPct },
        score: dp(30 + Math.min(50, -loPct), 1),
      });
    }

    // Longest certain run of buys and of sells, counted in whole blocks.
    const best: Record<'buy' | 'sell', { blocks: Block[]; count: number }> = { buy: { blocks: [], count: 0 }, sell: { blocks: [], count: 0 } };
    let run: { side: 'buy' | 'sell' | null; blocks: Block[]; count: number } = { side: null, blocks: [], count: 0 };
    for (const b of blocks) {
      const side = sideOf(b);
      if (side === null) {
        run = { side: null, blocks: [], count: 0 };
        continue;
      }
      if (run.side !== side) run = { side, blocks: [], count: 0 };
      run.blocks.push(b);
      run.count += b.trades.length;
      if (run.count > best[side].count) best[side] = { blocks: [...run.blocks], count: run.count };
    }
    for (const side of ['buy', 'sell'] as const) {
      const r = best[side].blocks.flatMap((b) => b.trades);
      if (r.length >= MIN_RUN) {
        drafts.push({
          type: side === 'buy' ? 'buy_run' : 'sell_run',
          ts: r[0]!.ts,
          sigs: [r[0]!.sig, r[r.length - 1]!.sig],
          data: {
            count: r.length,
            usd: dp(r.reduce((s, t) => s + t.usd, 0)),
            seconds: r[r.length - 1]!.ts - r[0]!.ts,
            wallets: new Set(r.map((t) => t.wallet)).size,
          },
          score: dp(20 + Math.min(40, r.length), 1),
        });
      }
    }

    // Pressure flip: one group of trades is mostly buying, the next mostly
    // selling, or the reverse. A group is whole blocks, closed as soon as it
    // holds 20 trades; a short group left at the end is not used.
    if (win.length >= FLIP_BLOCK * 2) {
      const groups: { net: number; buyPct: number; first: Trade }[] = [];
      let group: Trade[] = [];
      for (const b of blocks) {
        group.push(...b.trades);
        if (group.length < FLIP_BLOCK) continue;
        const buyUsd = group.filter((t) => t.side === 'buy').reduce((s, t) => s + t.usd, 0);
        const total = group.reduce((s, t) => s + t.usd, 0);
        if (total > 0) groups.push({ net: (2 * buyUsd - total) / total, buyPct: (buyUsd / total) * 100, first: group[0]! });
        group = [];
      }
      let flip: { strength: number; before: (typeof groups)[number]; after: (typeof groups)[number] } | null = null;
      for (let i = 0; i + 1 < groups.length; i++) {
        const a = groups[i]!;
        const b = groups[i + 1]!;
        if (Math.sign(a.net) !== Math.sign(b.net) && Math.abs(a.net) >= 0.6 && Math.abs(b.net) >= 0.6) {
          const strength = Math.abs(a.net) + Math.abs(b.net);
          if (!flip || strength > flip.strength) flip = { strength, before: a, after: b };
        }
      }
      if (flip) {
        drafts.push({
          type: 'pressure_flip',
          ts: flip.after.first.ts,
          sigs: [flip.after.first.sig],
          data: {
            from: flip.before.net > 0 ? 'buying' : 'selling',
            to: flip.after.net > 0 ? 'buying' : 'selling',
            buyPctBefore: dp(flip.before.buyPct, 0),
            buyPctAfter: dp(flip.after.buyPct, 0),
          },
          score: dp(30 + 10 * flip.strength, 1),
        });
      }
    }

    // Liquidity added and removed. A move has to matter to this match: at
    // least $100, and at least 0.25% of the value traded in the window.
    const liquidityFloor = Math.max(MIN_LIQUIDITY_USD, MIN_LIQUIDITY_SHARE * volumeUsd);
    for (const kind of ['add', 'remove'] as const) {
      const list = inWindow
        .filter((e) => e.kind === kind && e.usd >= liquidityFloor)
        .sort((a, b) => b.usd - a.usd || a.ts - b.ts || cmp(a.sig, b.sig))
        .slice(0, 3);
      for (const e of list) {
        const weight = Math.min(1, e.usd / Math.max(volumeUsd, 1));
        drafts.push({
          type: kind === 'add' ? 'liquidity_add' : 'liquidity_remove',
          ts: e.ts,
          sigs: [e.sig],
          data: { usd: dp(e.usd), wallet: e.wallet, source: e.source },
          score: dp(kind === 'remove' ? 45 + 55 * weight : 35 + 25 * weight, 1),
        });
      }
    }

    // LP tokens burned with nothing withdrawn.
    const burns = inWindow
      .filter((e) => e.kind === 'burn' && (e.lpAmount ?? 0) > 0)
      .sort((a, b) => (b.lpSharePct ?? 0) - (a.lpSharePct ?? 0) || (b.lpAmount ?? 0) - (a.lpAmount ?? 0) || a.ts - b.ts || cmp(a.sig, b.sig))
      .slice(0, 2);
    for (const e of burns) {
      drafts.push({
        type: 'lp_burn',
        ts: e.ts,
        sigs: [e.sig],
        data: { lpTokens: e.lpAmount ?? 0, ...(e.lpSharePct !== undefined ? { sharePct: e.lpSharePct } : {}), wallet: e.wallet, source: e.source },
        score: dp(45 + 0.45 * (e.lpSharePct ?? 0), 1),
      });
    }

    // Comeback: a real dip, then a recovery from the low. The peak has to be
    // in a later second than the low: inside one second there is no telling
    // which price came first.
    if (loPct <= -5) {
      let peak: Trade | null = null;
      for (const t of priced) {
        if (t.ts <= lo.ts) continue;
        if (!peak || t.priceUsd > peak.priceUsd) peak = t;
      }
      if (peak) {
        const pct = dp((peak.priceUsd / lo.priceUsd - 1) * 100, 1);
        if (pct >= 20) {
          drafts.push({
            type: 'comeback',
            ts: peak.ts,
            sigs: [lo.sig, peak.sig],
            data: {
              lowPriceUsd: sig(lo.priceUsd, 6),
              peakPriceUsd: sig(peak.priceUsd, 6),
              pctFromLow: pct,
              seconds: peak.ts - lo.ts,
            },
            score: dp(35 + Math.min(50, pct / 2), 1),
          });
        }
      }
    }

    // Quiet period: the longest gap with no trades.
    if (win.length >= 3) {
      const gaps: number[] = [];
      let longest = { seconds: 0, i: 0 };
      for (let i = 1; i < win.length; i++) {
        const g = win[i]!.ts - win[i - 1]!.ts;
        gaps.push(g);
        if (g > longest.seconds) longest = { seconds: g, i };
      }
      const typicalGap = Math.max(median(gaps), 1);
      if (longest.seconds >= 60 && longest.seconds >= 5 * typicalGap) {
        drafts.push({
          type: 'quiet',
          ts: win[longest.i - 1]!.ts,
          sigs: [win[longest.i - 1]!.sig, win[longest.i]!.sig],
          data: { seconds: longest.seconds, untilWindowEnd: false },
          score: dp(15 + Math.min(25, longest.seconds / 60), 1),
        });
      }
      // Trading that stops and never resumes before the window ends. Only
      // called on settled history, never on a window that ends "now".
      const tail = to - last.ts;
      const settled = record.source.fetchedAt - to >= 900;
      if (settled && tail >= 60 && tail >= 5 * typicalGap && tail > longest.seconds) {
        drafts.push({
          type: 'quiet',
          ts: last.ts,
          sigs: [last.sig],
          data: { seconds: tail, untilWindowEnd: true },
          score: dp(30 + Math.min(40, tail / 30), 1),
        });
      }
    }

    // Kick-off and full time, placed around everything found above.
    const earliest = drafts.reduce((m, d) => Math.min(m, d.ts), first.ts);
    const latest = drafts.reduce((m, d) => Math.max(m, d.ts), last.ts);
    for (const d of drafts) if (d.type === 'crowd') d.ts = earliest;
    drafts.push({
      type: 'kickoff',
      ts: earliest,
      sigs: [opening.sig],
      data: {
        priceUsd: sig(kickoffPrice, 6),
        poolCreatedInWindow: record.pool.createdAt !== null && record.pool.createdAt >= from && record.pool.createdAt <= to,
      },
      score: 25,
    });
    drafts.push({
      type: 'full_time',
      ts: latest,
      sigs: [closing.sig],
      data: {
        priceUsd: sig(closing.priceUsd, 6),
        pctFromKickoff: pctFromKickoff(closing.priceUsd),
        trades: win.length,
        volumeUsd: dp(volumeUsd),
        seconds: last.ts - first.ts,
      },
      score: 55,
    });
  }

  // Order, then give stable ids. The comparator ends on the whole event, so
  // two different drafts never compare as equal.
  const order = (t: EventType): number => TYPE_ORDER.indexOf(t);
  drafts.sort(
    (a, b) => a.ts - b.ts || order(a.type) - order(b.type) || cmp(a.sigs.join(), b.sigs.join()) || cmp(canonicalJson(a.data), canonicalJson(b.data)),
  );
  const counts = new Map<EventType, number>();
  const events: MatchEvent[] = drafts.map((d) => {
    const n = (counts.get(d.type) ?? 0) + 1;
    counts.set(d.type, n);
    return { id: `${d.type}-${n}`, ...d };
  });

  return {
    version: 1,
    detector: 2,
    pool: record.pool.address,
    token: record.token,
    window: record.window,
    recordHash: hashOf(record),
    events,
    selected: select(events, lines),
  };
}

/**
 * Choose the events a clip keeps: always the closing whistle, the kick-off
 * when there is room for it (so the opening line has its own event), and the
 * single biggest moment; then the highest scores, at most two of any one type.
 */
export function select(events: MatchEvent[], lines: number): string[] {
  if (events.length === 0 || lines <= 0) return [];
  const chosen = new Set<string>();
  const perType = new Map<EventType, number>();
  const take = (e: MatchEvent): void => {
    chosen.add(e.id);
    perType.set(e.type, (perType.get(e.type) ?? 0) + 1);
  };
  const ranked = [...events].sort((a, b) => b.score - a.score || a.ts - b.ts || cmp(a.id, b.id));
  const fullTime = events.find((e) => e.type === 'full_time');
  if (fullTime && lines >= 2) take(fullTime);
  const kickoff = events.find((e) => e.type === 'kickoff');
  if (kickoff && lines >= 3) take(kickoff);
  for (const e of ranked) {
    if (chosen.size >= lines) break;
    if (chosen.has(e.id)) continue;
    if ((perType.get(e.type) ?? 0) >= 2) continue;
    take(e);
  }
  return events.filter((e) => chosen.has(e.id)).map((e) => e.id);
}
