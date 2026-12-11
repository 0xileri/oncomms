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
  /** The block time of the report, epoch seconds: the moment the hashes were fixed. Reports written before this was kept have none. */
  time?: number;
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
  /** `lines` is the hash of the captions with their event ids; clips made before it existed have none. */
  hashes: { record: string; events: string; lines?: string };
  /** The detector and number-check version this clip was made with. Absent means version 1. */
  detector?: 2;
  source: string;
  /** True when the audio has the crowd mixed under the voice. */
  crowd?: boolean;
  /** Set once the match report is onchain. */
  report?: ReportRef;
}

/** The share of a line during which the chart waits at that line's event before moving on. */
const DWELL = 0.7;

/**
 * Which moment of the match the chart has reached at a given audio time.
 * The chart is at each event when its line begins and waits there for most of
 * the line, then travels to the next event while the line finishes. A clip
 * whose first line starts at once opens on that line's event.
 */
export function windowTimeAt(clip: ClipData, audioSeconds: number): number {
  const { from, to } = clip.window;
  const inWindow = (ts: number): number => Math.min(to, Math.max(from, ts));
  const first = clip.lines[0];
  const anchors: [number, number][] = [[0, first && first.start <= 0 ? inWindow(first.ts) : from]];
  // Keep both axes moving forward.
  const add = (audio: number, ts: number): void => {
    const prev = anchors[anchors.length - 1]!;
    anchors.push([Math.max(prev[0] + 0.001, audio), Math.max(prev[1], inWindow(ts))]);
  };
  for (const l of clip.lines) {
    add(l.start, l.ts);
    add(l.start + Math.max(0, l.end - l.start) * DWELL, l.ts);
  }
  add(Math.max(clip.durationSeconds - 1, clip.lines[clip.lines.length - 1]?.end ?? 0), to);
  if (audioSeconds <= 0) return anchors[0]![1];
  for (let i = 1; i < anchors.length; i++) {
    const [a0, w0] = anchors[i - 1]!;
    const [a1, w1] = anchors[i]!;
    if (audioSeconds <= a1) return w0 + ((audioSeconds - a0) / (a1 - a0)) * (w1 - w0);
  }
  return clip.window.to;
}
