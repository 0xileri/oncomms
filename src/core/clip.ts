import { hashOf, sig } from './canonical';
import { detect, detectorVersionOf, withoutPriceOutliers } from './detect';
import { withoutPriceOutliersV1 } from './detect-v1';
import { sortTrades } from './order';
import type { Script } from './script';
import type { ClipBar, ClipData, ClipLine } from './clip-types';
import type { TradeRecord } from './types';
import type { TimedLine } from './voice';

const TARGET_BARS = 90;
const TAIL_SECONDS = 1.6;

/**
 * The stretch of the window the chart shows. A window recorded "up to now"
 * can run past the last trade, which would leave most of the chart empty, so
 * the chart ends shortly after the last trade.
 */
export function chartWindow(record: TradeRecord): { from: number; to: number } {
  const { from, to } = record.window;
  const inWindow = record.trades.filter((t) => t.ts >= from && t.ts <= to);
  if (inWindow.length === 0) return { from, to };
  const last = inWindow.reduce((m, t) => Math.max(m, t.ts), from);
  const settled = record.source.fetchedAt - to >= 900;
  // On settled history the silence after the last trade is part of the story.
  if (settled) return { from, to };
  return { from, to: Math.min(to, last + Math.max(2, Math.round((last - from) * 0.03))) };
}

/** Price bars built from the trades themselves, so short windows still have a chart. */
export function buildBars(record: TradeRecord): { bars: ClipBar[]; barSeconds: number } {
  const { from, to } = chartWindow(record);
  const barSeconds = Math.max(1, Math.ceil((to - from + 1) / TARGET_BARS));
  const win = sortTrades(record.trades).filter((t) => t.ts >= from && t.ts <= to);
  // The same price filter the record's detector uses, so the chart and the events agree.
  const confirmed = detectorVersionOf(record) === 1 ? withoutPriceOutliersV1 : withoutPriceOutliers;
  const priced = new Set(confirmed(win.filter((t) => !t.anomalous)).map((t) => t.id));
  const count = Math.ceil((to - from + 1) / barSeconds);
  const buyers = new Set<string>();
  const sellers = new Set<string>();
  const bars: ClipBar[] = [];
  let i = 0;
  let last = win.find((t) => priced.has(t.id))?.priceUsd ?? win[0]?.priceUsd ?? 0;
  for (let b = 0; b < count; b++) {
    const t0 = from + b * barSeconds;
    const bar: ClipBar = { t: t0, o: last, h: last, l: last, c: last, buyers: 0, sellers: 0, buyUsd: 0, sellUsd: 0 };
    while (i < win.length && win[i]!.ts < t0 + barSeconds) {
      const t = win[i]!;
      (t.side === 'buy' ? buyers : sellers).add(t.wallet);
      if (t.side === 'buy') bar.buyUsd += t.usd;
      else bar.sellUsd += t.usd;
      if (priced.has(t.id)) {
        bar.h = Math.max(bar.h, t.priceUsd);
        bar.l = Math.min(bar.l, t.priceUsd);
        bar.c = t.priceUsd;
      }
      i++;
    }
    last = bar.c;
    bar.buyers = buyers.size;
    bar.sellers = sellers.size;
    bar.buyUsd = sig(bar.buyUsd, 8);
    bar.sellUsd = sig(bar.sellUsd, 8);
    bars.push(bar);
  }
  return { bars, barSeconds };
}

/**
 * Hash of what a clip says: each line's event id and caption, in order. With
 * this in the match report, a caption cannot be changed afterwards without
 * the change showing.
 */
export function linesHash(lines: { eventId: string; caption: string }[]): string {
  return hashOf(lines.map((l) => [l.eventId, l.caption]));
}

/** Put a record, its script and the voiced timings together into one clip. */
export function buildClip(id: string, record: TradeRecord, script: Script, timings: TimedLine[], audio: string): ClipData {
  const list = detect(record);
  const { bars, barSeconds } = buildBars(record);
  const events = new Map(list.events.map((e) => [e.id, e]));
  const timing = new Map(timings.map((t) => [t.eventId, t]));
  const shown = chartWindow(record);
  const priceAt = (ts: number): number => {
    const bar = bars[Math.min(bars.length - 1, Math.max(0, Math.floor((ts - shown.from) / barSeconds)))];
    return bar?.c ?? 0;
  };
  const lines: ClipLine[] = [];
  for (const line of script.lines) {
    const e = events.get(line.eventId);
    const t = timing.get(line.eventId);
    if (!e || !t) throw new Error(`Script line ${line.eventId} has no matching event or timing`);
    const own = e.data.priceUsd;
    lines.push({
      eventId: e.id,
      type: e.type,
      ts: e.ts,
      sigs: e.sigs,
      caption: line.caption,
      start: sig(t.start, 6),
      end: sig(t.end, 6),
      priceUsd: typeof own === 'number' ? own : priceAt(e.ts),
    });
  }
  const audioEnd = timings.reduce((m, t) => Math.max(m, t.end), 0);
  return {
    id,
    token: record.token,
    counterSymbol: record.counterToken.symbol,
    pool: { address: record.pool.address, name: record.pool.name, dex: record.pool.dex },
    window: shown,
    barSeconds,
    bars,
    lines,
    audio,
    durationSeconds: sig(audioEnd + TAIL_SECONDS, 6),
    // Clips of version 1 records are rebuilt exactly as they were first made, without the newer fields.
    hashes: { record: list.recordHash, events: hashOf(list), ...(list.detector ? { lines: linesHash(lines) } : {}) },
    source: record.source.api,
    ...(list.detector ? { detector: list.detector } : {}),
  };
}

export type { ClipBar, ClipData, ClipLine } from './clip-types';
export { windowTimeAt } from './clip-types';
