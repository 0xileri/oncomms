/**
 * Sizes and text fitting for the clip video. Plain arithmetic with no React or
 * browser calls, so every frame lays out the same way and it can be tested.
 */

/** Where a clip can be checked, printed in the video so a shared file leads back to its proof. */
export const SITE = 'oncomms.up.railway.app';

/**
 * The host name to print for a site address such as "https://example.com/".
 * Falls back to the On Comms host when the address cannot be read, so the video never prints an empty one.
 */
export function siteHost(url: string | undefined): string {
  try {
    return new URL(url ?? '').host || SITE;
  } catch {
    return SITE;
  }
}

/** The data credit for a clip, from the API its trades came from. */
export function dataCredit(source: string): string {
  return source === 'geckoterminal-public' ? 'Data by GeckoTerminal API' : 'Data by CoinGecko API';
}

export interface Layout {
  /** Layout unit: 1 on a frame whose short side is 1080 px. */
  u: number;
  portrait: boolean;
  pad: number;
  /** Space kept free of text at the bottom, where players draw their controls. */
  bottom: number;
  innerW: number;
  header: number;
  /** Height of the token name row (and of the scoreboard beside it in 16:9). */
  fixture: number;
  scoreboard: number;
  gap: number;
  /** Outer height of the chart box, border included. */
  chart: number;
  chartBorder: number;
  /** Height of one row of notes under the chart, and how many rows there are. */
  noteRow: number;
  noteRows: number;
  /** What is left for the caption. Every other row has a fixed height, so the caption cannot push the chart. */
  caption: number;
  /** Size of the small labels. */
  small: number;
}

export function layout(width: number, height: number): Layout {
  const portrait = height > width;
  const u = Math.min(width, height) / 1080;
  const pad = 56 * u;
  const bottom = portrait ? Math.max(pad, height * 0.1) : pad;
  const header = 56 * u;
  const fixture = 88 * u;
  const scoreboard = 72 * u;
  const gap = 24 * u;
  const chart = portrait ? height * 0.4 : height * 0.5;
  const noteRow = (portrait ? 40 : 36) * u;
  const noteRows = portrait ? 2 : 1;
  const notes = 12 * u + noteRow * noteRows;
  // In 16:9 the scoreboard sits beside the token name instead of under it.
  const top = portrait ? fixture + gap + scoreboard : fixture;
  const used = header + gap + top + gap + chart + notes;
  return {
    u,
    portrait,
    pad,
    bottom,
    innerW: width - pad * 2,
    header,
    fixture,
    scoreboard,
    gap,
    chart,
    chartBorder: 2 * u,
    noteRow,
    noteRows,
    caption: height - pad - bottom - used,
    small: (portrait ? 30 : 26) * u,
  };
}

/** Rough width of one character, in ems. Leans wide so text is given more room than it needs. */
function charWidth(ch: string, display: boolean): number {
  if (ch === ' ') return 0.28;
  const code = ch.codePointAt(0) ?? 0;
  // Chinese, Japanese, Korean and emoji are drawn about square.
  if (code >= 0x2e80) return 1;
  if (/[A-Z]/.test(ch)) return display ? 0.76 : 0.68;
  if (/[0-9$%]/.test(ch)) return display ? 0.7 : 0.64;
  if (/[.,:;!'|]/.test(ch)) return display ? 0.36 : 0.3;
  return display ? 0.64 : 0.56;
}

/** Rough width of a run of text, in ems. `display` is the heavy headline face, otherwise the body face. */
export function textWidth(text: string, display = true): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, display);
  return w * 1.06;
}

/** The largest font size up to `base` at which `text` fits on one line of width `maxW`. */
export function fitLine(text: string, maxW: number, base: number, display = true): number {
  const w = textWidth(text, display);
  return w * base <= maxW ? base : maxW / w;
}

/** How many lines `text` takes when wrapped at word breaks. */
export function wrappedLines(text: string, maxW: number, size: number, display = true): number {
  const space = 0.28 * 1.06 * size;
  let lines = 1;
  let x = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const w = textWidth(word, display) * size;
    if (x > 0 && x + space + w > maxW) {
      lines++;
      x = w;
    } else {
      x += (x > 0 ? space : 0) + w;
    }
    // A single word wider than the line breaks across several.
    if (x > maxW) {
      lines += Math.ceil(x / maxW) - 1;
      x = x % maxW;
    }
  }
  return lines;
}

export const CAPTION_LINE_HEIGHT = 1.22;

/**
 * The font size for a caption: `base` when it fits the caption box, smaller
 * for a long one, never below 40% of `base`.
 */
export function fitCaption(text: string, boxW: number, boxH: number, base: number): number {
  // Leave slack for the estimate being off by a little.
  const room = boxH * 0.86;
  let size = base;
  while (size > base * 0.4 && wrappedLines(text, boxW, size) * CAPTION_LINE_HEIGHT * size > room) size *= 0.96;
  return Math.max(size, base * 0.4);
}

/**
 * Where to draw a marker's label so that it stays inside the plot and off the
 * candles: above the highest candle under it when there is room, otherwise
 * below the lowest, otherwise against the roomier edge.
 * `top` and `bottom` give the highest and lowest y of what is drawn between
 * two x positions (the candles there, and the marker).
 * Returns the label's left edge and its text baseline.
 */
export function placeLabel(o: {
  x: number;
  labelW: number;
  size: number;
  plotW: number;
  plotH: number;
  margin: number;
  top: (x0: number, x1: number) => number;
  bottom: (x0: number, x1: number) => number;
}): { x: number; y: number } {
  const x = Math.min(Math.max(o.margin, o.plotW - o.labelW - o.margin), Math.max(o.margin, o.x - o.labelW / 2));
  const top = o.top(x, x + o.labelW);
  const bottom = o.bottom(x, x + o.labelW);
  const ascent = o.size * 0.8;
  const descent = o.size * 0.25;
  const above = top - o.margin - descent;
  const below = bottom + o.margin + ascent;
  const minY = o.margin + ascent;
  const maxY = o.plotH - o.margin - descent;
  if (above >= minY) return { x, y: above };
  if (below <= maxY) return { x, y: below };
  return { x, y: top > o.plotH - bottom ? minY : maxY };
}
