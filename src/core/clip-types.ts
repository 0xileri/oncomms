/**
 * Clip data and timing. No Node imports: this file is also loaded in the browser.
 */
import type { EventType } from './types';

export interface ClipBar {
  /** Bucket start, epoch seconds (UTC). */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** Unique wallets that have bought and sold, from kick-off up to the end of this bar. */
  buyers: number;
  sellers: number;
  /** Value traded in this bar, USD. */
  buyUsd: number;
  sellUsd: number;
}

export interface ClipLine {
  eventId: string;
  type: EventType;
  /** When the event happened, epoch seconds (UTC). */
  ts: number;
  sigs: string[];
  caption: string;
  /** Where the line sits in the audio, seconds. */
  start: number;
  end: number;
  /** Price at the event, for its marker on the chart. */
  priceUsd: number;
}

/** Where a clip's match report was written on Solana. */
export interface ReportRef {
  cluster: 'devnet' | 'mainnet-beta';
  signature: string;
  /** The wallet that signed it. */
  wallet: string;
  slot: number;
}

/** Everything the player and the renderer need to show one clip. */
export interface ClipData {
  id: string;
  token: { symbol: string; address: string };
  counterSymbol: string;
  pool: { address: string; name: string; dex: string };
  window: { from: number; to: number };
  barSeconds: number;
  bars: ClipBar[];
  lines: ClipLine[];
  /** Audio file, relative to the site root. */
  audio: string;
  durationSeconds: number;
  hashes: { record: string; events: string };
  source: string;
  /** True when the audio has the crowd mixed under the voice. */
  crowd?: boolean;
  /** Set once the match report is onchain. */
  report?: ReportRef;
}

/**
 * Which moment of the match the chart has reached at a given audio time.
 * The chart reaches each event as its line begins, and moves evenly between.
 */
export function windowTimeAt(clip: ClipData, audioSeconds: number): number {
  const anchors: [number, number][] = [[0, clip.window.from]];
  for (const l of clip.lines) {
    const prev = anchors[anchors.length - 1]!;
    // Keep both axes moving forward.
    anchors.push([Math.max(prev[0] + 0.001, l.start), Math.max(prev[1], l.ts)]);
  }
  const lastTs = anchors[anchors.length - 1]![1];
  anchors.push([Math.max(anchors[anchors.length - 1]![0] + 0.001, clip.durationSeconds - 1), Math.max(lastTs, clip.window.to)]);
  if (audioSeconds <= 0) return clip.window.from;
  for (let i = 1; i < anchors.length; i++) {
    const [a0, w0] = anchors[i - 1]!;
    const [a1, w1] = anchors[i]!;
    if (audioSeconds <= a1) return w0 + ((audioSeconds - a0) / (a1 - a0)) * (w1 - w0);
  }
  return clip.window.to;
}
