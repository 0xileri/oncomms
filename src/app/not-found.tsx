import Link from 'next/link';
import { SiteFooter, SiteHeader } from './Chrome';

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="wrap">
        <section className="notice">
          <p className="label">404</p>
          <h1 className="notice-title">No match here</h1>
          <p className="sub">This clip does not exist, or the link is wrong.</p>
          <Link className="btn btn-primary" href="/">
            Call a match
          </Link>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
