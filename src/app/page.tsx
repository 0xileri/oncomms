import type { Metadata } from 'next';
import Link from 'next/link';
import type { ClipData } from '../core/clip-types';
import { PER_VISITOR_LIMIT } from '../server/limits';
import { featuredClip, listClips } from '../server/store';
import { CallForm } from './CallForm';
import { SiteFooter, SiteHeader } from './Chrome';
import { ClipView } from './clip/[id]/ClipView';
import { clipFacts } from './clip-facts';
import { siteHost } from '../video/layout';
import { SITE_DESCRIPTION, SITE_URL, repoLink, shownName } from './site';

export const dynamic = 'force-dynamic';

const TITLE = 'On Comms: every token has a match';

export const metadata: Metadata = {
  title: TITLE,
  alternates: { canonical: '/' },
  openGraph: { type: 'website', url: '/', siteName: 'On Comms', title: TITLE, description: SITE_DESCRIPTION },
  twitter: { card: 'summary_large_image', title: TITLE, description: SITE_DESCRIPTION },
};

/** The line that sums a clip up: its full-time call, or its last line. */
function closingLine(clip: ClipData): string {
  const line = clip.lines.find((l) => l.type === 'full_time') ?? clip.lines[clip.lines.length - 1];
  return line?.caption ?? '';
}

export default async function Home() {
  // The top slot is a shipped sample (or the clip FEATURED_CLIP names), so a visitor's call cannot take it.
  const [featured, clips] = await Promise.all([featuredClip(), listClips()]);
  const others = clips.filter((c) => c.id !== featured?.id);
  return (
    <>
      <SiteHeader />
      <main id="main" className="wrap">
        <section className="hero">
          <p className="label">Solana tokens, called like football</p>
          <h1 className="hero-title">
            Every token has a match. <em>Hear it called.</em>
          </h1>
          <p className="lede">
            Paste a Solana token or pool. You get a voiced commentary clip of its last minutes of trading, and <strong>every line links to the transaction behind it</strong>.
          </p>
          <CallForm dailyLimit={PER_VISITOR_LIMIT} />
        </section>

        {featured ? (
          <section className="section" aria-labelledby="featured">
            <h2 className="label" id="featured">
              Featured match
            </h2>
            <ClipView clip={featured} facts={await clipFacts(featured.id)} embedded site={siteHost(SITE_URL)} origin={SITE_URL} repo={repoLink({ REPO_PUBLIC: process.env.REPO_PUBLIC })} />
          </section>
        ) : null}

        <section className="section" aria-labelledby="latest">
          <h2 className="label" id="latest">
            Latest matches
          </h2>
          {others.length > 0 ? (
            <ul className="results">
              {others.map((c) => (
                <li key={c.id}>
                  <Link className="result" href={`/clip/${c.id}`}>
                    <span className="result-name">{shownName(c.token.symbol)}</span>
                    <span className="result-line">{closingLine(c)}</span>
                    <span className="result-meta">
                      {shownName(c.pool.dex)} · {new Date(c.window.to * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC · {c.lines.length} lines
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">{featured ? 'No other matches yet.' : 'No matches called yet.'} Paste an address above, or pick a trending pool, to call one.</p>
          )}
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
