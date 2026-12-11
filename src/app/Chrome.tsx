import Link from 'next/link';

/** The bar at the top of every page. */
export function SiteHeader() {
  return (
    <header className="wrap top">
      <Link className="brand" href="/" aria-label="On Comms, home">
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
