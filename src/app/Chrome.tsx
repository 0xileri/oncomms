import Link from 'next/link';

/** The brand mark: a pitch's centre circle in lemon, with the halfway line drawn as a voice waveform. */
export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
      <circle cx="18" cy="18" r="16" fill="var(--accent)" stroke="var(--text)" strokeWidth="2.5" />
      <g stroke="var(--text)" strokeWidth="2.6" strokeLinecap="round">
        <path d="M9.5 15.5v5" />
        <path d="M13.75 12v12" />
        <path d="M18 8.5v19" />
        <path d="M22.25 13v10" />
        <path d="M26.5 16v4" />
      </g>
    </svg>
  );
}

/** The bar at the top of every page. */
export function SiteHeader() {
  return (
    <header className="wrap top">
      <Link className="brand" href="/" aria-label="On Comms, home">
        <BrandMark />
        ON COMMS
      </Link>
      <span className="top-note">Every token has a match.</span>
    </header>
  );
}

/** The line at the bottom of every page. */
export function SiteFooter() {
  return (
    <footer className="wrap foot">
      <span>Every line is a real onchain event, linked to its transaction.</span>
      <span className="foot-credit">Data by CoinGecko API</span>
    </footer>
  );
}
