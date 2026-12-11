import { dp, hashOf, sig } from './canonical';
import { sortTrades } from './order';
import type { EventList, EventType, MatchEvent, Trade, TradeRecord } from './types';

/**
 * Version 1 of the event detector, kept exactly as it was when the first clips
 * were made. Their event lists are hashed in match reports already written to
 * Solana, so this file is never changed: it exists so those lists can be
 * derived again, bit for bit. New clips use the detector in detect.ts.
 *
 * Known limits of this version, all fixed in version 2: runs, flips and the
 * opening and closing prices follow the listed order of trades inside a
 * block, which is not a real order; a comeback can peak in the same second as
 * its low; liquidity moves after the last trade sort after full time.
 */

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

/**
 * Drop trades whose price no nearby trade agrees with. A single print at a
 * wildly different price is not called as a high or a low; a real move shows
 * up in the trades around it.
 */
export function withoutPriceOutliersV1(trades: Trade[], reach = 5, factor = 3): Trade[] {
  return trades.filter((t, i) => {
    const near: number[] = [];
    for (let j = Math.max(0, i - reach); j <= Math.min(trades.length - 1, i + reach); j++) {
      if (j !== i) near.push(trades[j]!.priceUsd);
    }
    if (near.length < 2) return true;
    const m = median(near);
    return m > 0 && t.priceUsd <= m * factor && t.priceUsd >= m / factor;
  });
}

/** Turn a trade record into its version 1 event list. */
export function detectV1(record: TradeRecord, lines = 7): EventList {
  const { from, to } = record.window;
  const all = sortTrades(record.trades);
  const win = all.filter((t) => t.ts >= from && t.ts <= to);
  const drafts: Draft[] = [];

  if (win.length > 0) {
    const clean = win.filter((t) => !t.anomalous);
    const confirmed = withoutPriceOutliersV1(clean);
    const priced = confirmed.length > 0 ? confirmed : clean.length > 0 ? clean : win;
    const first = win[0]!;
    const last = win[win.length - 1]!;
    const kickoffPrice = priced[0]!.priceUsd;
    const volumeUsd = win.reduce((s, t) => s + t.usd, 0);
    const pctFromKickoff = (price: number): number => dp((price / kickoffPrice - 1) * 100, 1);

    // Kick-off.
    drafts.push({
      type: 'kickoff',
      ts: first.ts,
      sigs: [first.sig],
      data: {
        priceUsd: sig(kickoffPrice, 6),
        poolCreatedInWindow: record.pool.createdAt !== null && record.pool.createdAt >= from && record.pool.createdAt <= to,
      },
      score: 25,
    });

    // The crowd: who is buying and who is selling.
    const buyers = new Set(win.filter((t) => t.side === 'buy').map((t) => t.wallet));
    const sellers = new Set(win.filter((t) => t.side === 'sell').map((t) => t.wallet));
    const buys = win.filter((t) => t.side === 'buy');
    const sells = win.filter((t) => t.side === 'sell');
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
    const top = [...byWallet.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))[0];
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
    // Above the p99 and well clear of an ordinary trade, so a pool of
    // same-sized trades has no "big" ones.
    const threshold = byPercentile ? Math.max(percentile(baseline, 99), BIG_TIMES_MEDIAN * median(baseline)) : 0;
    const maxUsd = clean.reduce((m, t) => Math.max(m, t.usd), 0);
    const bySize = (a: Trade, b: Trade): number => b.usd - a.usd || a.ts - b.ts || (a.id < b.id ? -1 : 1);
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
      for (const t of pool.slice(0, BIG_TRADES_PER_SIDE)) {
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

    // Longest run of buys and longest run of sells.
    const best: Record<'buy' | 'sell', Trade[]> = { buy: [], sell: [] };
    let run: Trade[] = [];
    for (const t of win) {
      if (run.length > 0 && run[0]!.side !== t.side) run = [];
      run.push(t);
      if (run.length > best[t.side].length) best[t.side] = [...run];
    }
    for (const side of ['buy', 'sell'] as const) {
      const r = best[side];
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

    // Pressure flip: one block of trades is mostly buying, the next mostly selling, or the reverse.
    if (win.length >= FLIP_BLOCK * 2) {
      const blocks: { net: number; buyPct: number; first: Trade }[] = [];
      for (let i = 0; i + FLIP_BLOCK <= win.length; i += FLIP_BLOCK) {
        const b = win.slice(i, i + FLIP_BLOCK);
        const buyUsd = b.filter((t) => t.side === 'buy').reduce((s, t) => s + t.usd, 0);
        const total = b.reduce((s, t) => s + t.usd, 0);
        if (total <= 0) continue;
        blocks.push({ net: (2 * buyUsd - total) / total, buyPct: (buyUsd / total) * 100, first: b[0]! });
      }
      let flip: { strength: number; before: (typeof blocks)[number]; after: (typeof blocks)[number] } | null = null;
      for (let i = 0; i + 1 < blocks.length; i++) {
        const a = blocks[i]!;
        const b = blocks[i + 1]!;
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
      const list = record.liquidity
        .filter((e) => e.kind === kind && e.ts >= from && e.ts <= to && e.usd >= liquidityFloor)
        .sort((a, b) => b.usd - a.usd || a.ts - b.ts || (a.sig < b.sig ? -1 : 1))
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
    const burns = record.liquidity
      .filter((e) => e.kind === 'burn' && e.ts >= from && e.ts <= to && (e.lpAmount ?? 0) > 0)
      .sort((a, b) => (b.lpSharePct ?? 0) - (a.lpSharePct ?? 0) || (b.lpAmount ?? 0) - (a.lpAmount ?? 0) || a.ts - b.ts || (a.sig < b.sig ? -1 : 1))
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

    // Comeback: a real dip, then a recovery from the low.
    if (loPct <= -5) {
      let peak: Trade | null = null;
      for (const t of priced) {
        if (t.ts < lo.ts || t === lo) continue;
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

    // Full time.
    const closing = priced[priced.length - 1]!;
    drafts.push({
      type: 'full_time',
      ts: last.ts,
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

  // Order, then give stable ids.
  const order = (t: EventType): number => TYPE_ORDER.indexOf(t);
  drafts.sort(
    (a, b) => a.ts - b.ts || order(a.type) - order(b.type) || ((a.sigs[0] ?? '') < (b.sigs[0] ?? '') ? -1 : 1),
  );
  const counts = new Map<EventType, number>();
  const events: MatchEvent[] = drafts.map((d) => {
    const n = (counts.get(d.type) ?? 0) + 1;
    counts.set(d.type, n);
    return { id: `${d.type}-${n}`, ...d };
  });

  return {
    version: 1,
    pool: record.pool.address,
    token: record.token,
    window: record.window,
    recordHash: hashOf(record),
    events,
    selected: select(events, lines),
  };
}

/**
 * Choose the events a clip keeps: always the closing whistle and the single
 * biggest moment, then the highest scores, at most two of any one type.
 */
function select(events: MatchEvent[], lines: number): string[] {
  if (events.length === 0 || lines <= 0) return [];
  const chosen = new Set<string>();
  const perType = new Map<EventType, number>();
  const take = (e: MatchEvent): void => {
    chosen.add(e.id);
    perType.set(e.type, (perType.get(e.type) ?? 0) + 1);
  };
  const ranked = [...events].sort((a, b) => b.score - a.score || a.ts - b.ts || (a.id < b.id ? -1 : 1));
  const fullTime = events.find((e) => e.type === 'full_time');
  if (fullTime && lines >= 2) take(fullTime);
  for (const e of ranked) {
    if (chosen.size >= lines) break;
    if (chosen.has(e.id)) continue;
    if ((perType.get(e.type) ?? 0) >= 2) continue;
    take(e);
  }
  return events.filter((e) => chosen.has(e.id)).map((e) => e.id);
}
