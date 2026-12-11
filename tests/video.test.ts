import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { windowTimeAt, type ClipData, type ClipLine } from '../src/core/clip-types';
import { CAPTION_LINE_HEIGHT, SITE, dataCredit, fitCaption, fitLine, layout, placeLabel, siteHost, textWidth, wrappedLines } from '../src/video/layout';

const samples = readdirSync('samples');
const load = (name: string) => JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as ClipData;

function line(start: number, end: number, ts: number): ClipLine {
  return { eventId: `e-${start}`, type: 'big_buy', ts, sigs: [], caption: 'x', start, end, priceUsd: 1 };
}

function clipWith(lines: ClipLine[], durationSeconds = 30): ClipData {
  return {
    id: 'test',
    token: { symbol: 'T', address: '' },
    counterSymbol: 'SOL',
    pool: { address: '', name: 'T / SOL', dex: 'dex' },
    window: { from: 1000, to: 2000 },
    barSeconds: 10,
    bars: [],
    lines,
    audio: '',
    durationSeconds,
    hashes: { record: '', events: '' },
    source: 'coingecko-pro',
  };
}

describe('chart pacing', () => {
  it.each(samples)('%s: the chart is at each event when its line starts and never runs backwards', (name) => {
    const clip = load(name);
    let reached = clip.window.from;
    for (const l of clip.lines) {
      // An event earlier than one already called leaves the chart where it is.
      reached = Math.max(reached, l.ts);
      expect(windowTimeAt(clip, l.start)).toBeCloseTo(reached, 0);
    }
    let prev = -Infinity;
    for (let t = 0; t <= clip.durationSeconds; t += 1 / 30) {
      const now = windowTimeAt(clip, t);
      expect(now).toBeGreaterThanOrEqual(prev);
      expect(now).toBeGreaterThanOrEqual(clip.window.from);
      expect(now).toBeLessThanOrEqual(clip.window.to);
      prev = now;
    }
    expect(windowTimeAt(clip, clip.durationSeconds)).toBe(clip.window.to);
  });

  it('waits at an event for most of its line, then travels to the next one', () => {
    const clip = clipWith([line(0, 10, 1200), line(10.3, 20, 1900)]);
    expect(windowTimeAt(clip, 0)).toBe(1200);
    expect(windowTimeAt(clip, 1 / 30)).toBe(1200);
    expect(windowTimeAt(clip, 6.9)).toBe(1200);
    const mid = windowTimeAt(clip, 8.65);
    expect(mid).toBeGreaterThan(1400);
    expect(mid).toBeLessThan(1700);
    expect(windowTimeAt(clip, 10.3)).toBeCloseTo(1900, 0);
    expect(windowTimeAt(clip, 15)).toBeCloseTo(1900, 0);
  });

  it('approaches the first event gradually when the first line starts late', () => {
    const clip = clipWith([line(1, 10, 1500)]);
    expect(windowTimeAt(clip, 0)).toBe(1000);
    expect(windowTimeAt(clip, 0.5)).toBeCloseTo(1250, 0);
    expect(windowTimeAt(clip, 1)).toBeCloseTo(1500, 0);
  });

  it('copes with a clip that has no lines', () => {
    const clip = clipWith([], 5);
    expect(windowTimeAt(clip, 0)).toBe(1000);
    expect(windowTimeAt(clip, 5)).toBe(2000);
  });
});

describe('proof address', () => {
  it('prints the host of the address the site is served at', () => {
    expect(siteHost('https://oncomms.up.railway.app')).toBe(SITE);
    expect(siteHost('https://comms.example.com/')).toBe('comms.example.com');
    expect(siteHost('http://localhost:3000')).toBe('localhost:3000');
  });

  it('falls back to the On Comms host for an address it cannot read', () => {
    expect(siteHost(undefined)).toBe(SITE);
    expect(siteHost('')).toBe(SITE);
    expect(siteHost('not an address')).toBe(SITE);
  });

  it('is passed to the composition by the renderer and by both pages that show the player', () => {
    const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');
    expect(read('../src/server/render.ts')).toContain('site: siteHost(SITE_URL)');
    expect(read('../src/app/clip/[id]/page.tsx')).toContain('site={siteHost(SITE_URL)}');
    expect(read('../src/app/page.tsx')).toContain('site={siteHost(SITE_URL)}');
  });
});

describe('video fonts', () => {
  it('asks Google Fonts for the latin subset only, so a render makes no more font requests than it needs', () => {
    const source = readFileSync(new URL('../src/video/fonts.ts', import.meta.url), 'utf8');
    const subsets = [...source.matchAll(/subsets:\s*\[([^\]]*)\]/g)].map((m) => (m[1] ?? '').trim());
    expect(subsets).toEqual(["'latin'", "'latin'"]);
  });
});

describe('video layout', () => {
  const frames: [string, number, number][] = [
    ['9:16', 1080, 1920],
    ['16:9', 1920, 1080],
  ];

  it.each(frames)('%s: leaves the caption room for two shouted lines at full size', (_name, width, height) => {
    const L = layout(width, height);
    const base = 62 * L.u * (L.portrait ? 1 : 0.8);
    expect(L.caption).toBeGreaterThanOrEqual(2 * CAPTION_LINE_HEIGHT * base);
    // The chart keeps its full height whatever the caption is.
    expect(L.chart).toBe(height * (L.portrait ? 0.4 : 0.5));
  });

  it('keeps the bottom tenth of the 9:16 frame free for player controls', () => {
    expect(layout(1080, 1920).bottom).toBeGreaterThanOrEqual(192);
  });

  it.each(frames)('%s: a caption of any length fits its box', (_name, width, height) => {
    const L = layout(width, height);
    const boxW = L.innerW - 44 * L.u;
    const base = 62 * L.u * (L.portrait ? 1 : 0.8);
    const captions = [
      'GOAL!',
      'AND THE COUNTER-ATTACK IS ON! UP 47.1% FROM THE LOW AT 23:15!',
      'Kick-off, and a $2,038 buy opens the scoring inside the first five minutes of play.',
      'AND THE COUNTER-ATTACK IS ON! UP 47.1% FROM THE LOW AT 23:15! '.repeat(4),
    ];
    for (const c of captions) {
      const size = fitCaption(c, boxW, L.caption, base);
      expect(size).toBeLessThanOrEqual(base);
      expect(wrappedLines(c, boxW, size) * CAPTION_LINE_HEIGHT * size).toBeLessThanOrEqual(L.caption);
    }
    expect(fitCaption('GOAL!', boxW, L.caption, base)).toBe(base);
  });

  it('scales a long token symbol or clip address to one line', () => {
    expect(fitLine('CAT', 500, 84)).toBe(84);
    const long = 'SUPERCALIFRAGILISTIC';
    const size = fitLine(long, 500, 84);
    expect(size).toBeLessThan(84);
    expect(textWidth(long) * size).toBeLessThanOrEqual(500.001);
  });

  it('names the API the trades came from', () => {
    expect(dataCredit('coingecko-pro')).toBe('Data by CoinGecko API');
    expect(dataCredit('coingecko-demo')).toBe('Data by CoinGecko API');
    expect(dataCredit('geckoterminal-public')).toBe('Data by GeckoTerminal API');
  });

  it('keeps a marker label inside the plot and off the candles', () => {
    const plot = { plotW: 900, plotH: 700, margin: 10, size: 30, labelW: 280 };
    // A marker at the right edge with candles high on the chart: the label goes below them.
    const right = placeLabel({ ...plot, x: 880, top: () => 20, bottom: () => 300 });
    expect(right.x + plot.labelW).toBeLessThanOrEqual(plot.plotW - plot.margin);
    expect(right.y - plot.size * 0.8).toBeGreaterThanOrEqual(300);
    // Room above: the label sits above the highest candle.
    const left = placeLabel({ ...plot, x: 5, top: () => 200, bottom: () => 400 });
    expect(left.x).toBe(plot.margin);
    expect(left.y).toBeLessThan(200);
    // Candles fill the whole height: the label still stays inside.
    const full = placeLabel({ ...plot, x: 450, top: () => 5, bottom: () => 695 });
    expect(full.y - plot.size * 0.8).toBeGreaterThanOrEqual(plot.margin - 0.001);
    expect(full.y).toBeLessThanOrEqual(plot.plotH - plot.margin);
  });
});
