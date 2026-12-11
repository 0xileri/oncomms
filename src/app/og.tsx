import { ImageResponse } from 'next/og';

/** Link preview pictures are 1200 by 630, the size the large card on X and Open Graph expect. */
export const OG_SIZE = { width: 1200, height: 630 };

// The page's palette (globals.css). The picture is drawn outside the page, so the values are repeated here.
const BEIGE = '#f3ead8';
const INK = '#1d1a12';
const DIM = '#6b5f45';
const LEMON = '#f6de2a';
const STRIPE = 'rgba(60, 45, 10, 0.05)';

type Font = { name: string; data: ArrayBuffer; weight: 400; style: 'normal' };

const g = globalThis as unknown as { __oncommsOgFont?: Promise<Font[]> };

/**
 * Archivo Black, the display face of the site and the video. It is fetched from Google Fonts
 * once and kept. If that fails the picture is drawn in the built-in font instead.
 */
function displayFont(): Promise<Font[]> {
  if (g.__oncommsOgFont) return g.__oncommsOgFont;
  const loading = (async (): Promise<Font[]> => {
    const css = await (await fetch('https://fonts.googleapis.com/css2?family=Archivo+Black', { signal: AbortSignal.timeout(4000) })).text();
    const url = /src:\s*url\(([^)]+)\)\s*format\('(?:truetype|opentype)'\)/.exec(css)?.[1];
    if (!url) throw new Error('No TTF in the font stylesheet');
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`Font HTTP ${res.status}`);
    return [{ name: 'Archivo Black', data: await res.arrayBuffer(), weight: 400, style: 'normal' }];
  })();
  g.__oncommsOgFont = loading;
  // A failed fetch is tried again on the next picture.
  loading.catch(() => {
    g.__oncommsOgFont = undefined;
  });
  return loading;
}

/** The brand mark: the centre circle in lemon with the halfway line as a waveform. */
function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36">
      <circle cx="18" cy="18" r="16" fill={LEMON} stroke={INK} strokeWidth="2.5" />
      <path d="M9.5 15.5v5M13.75 12v12M18 8.5v19M22.25 13v10M26.5 16v4" stroke={INK} strokeWidth="2.6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

export interface OgCard {
  /** Small line above the headline. */
  kicker: string;
  /** The big line, in ink. */
  headline: string;
  /** A second big line on a lemon block. */
  marked?: string;
  /** A sentence under the headline. */
  line?: string;
}

/** Size of the headline for its length, so a long token symbol still fits the card. */
function headlineSize(text: string): number {
  const n = Array.from(text).length;
  return n <= 10 ? 104 : n <= 16 ? 84 : n <= 24 ? 64 : 52;
}

/** A link preview picture in the site's look: beige pitch, ink type, one lemon block. */
export async function ogCard(card: OgCard): Promise<ImageResponse> {
  const fonts = await displayFont().catch(() => undefined);
  const display = fonts ? 'Archivo Black' : undefined;
  const size = headlineSize(card.headline);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 64, backgroundColor: BEIGE, color: INK }}>
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} style={{ position: 'absolute', left: i * 192, top: 0, width: 96, height: 630, backgroundColor: STRIPE }} />
        ))}
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <Mark size={72} />
          <div style={{ marginLeft: 20, fontFamily: display, fontSize: 40, letterSpacing: 2 }}>ON COMMS</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
          <div style={{ fontSize: 26, letterSpacing: 4, color: DIM, textTransform: 'uppercase' }}>{card.kicker}</div>
          <div style={{ marginTop: 14, fontFamily: display, fontSize: size, lineHeight: 1, textTransform: 'uppercase' }}>{card.headline}</div>
          {card.marked ? (
            <div style={{ marginTop: 10, padding: '10px 16px 6px', backgroundColor: LEMON, fontFamily: display, fontSize: Math.min(size, 64), lineHeight: 1, textTransform: 'uppercase' }}>
              {card.marked}
            </div>
          ) : null}
          {card.line ? <div style={{ marginTop: 24, maxWidth: 1040, fontSize: 30, lineHeight: 1.3 }}>{card.line}</div> : null}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 24, color: DIM }}>
          <div>Every line is a real onchain event.</div>
          <div style={{ color: INK }}>Data by CoinGecko API</div>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts },
  );
}
