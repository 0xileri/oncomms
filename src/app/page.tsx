import Link from 'next/link';
import type { ClipData } from '../core/clip-types';
import { listClips } from '../server/store';
import { CallForm } from './CallForm';
import { SiteFooter, SiteHeader } from './Chrome';
import { ClipView } from './clip/[id]/ClipView';

export const dynamic = 'force-dynamic';

/** The line that sums a clip up: its full-time call, or its last line. */
function closingLine(clip: ClipData): string {
  const line = clip.lines.find((l) => l.type === 'full_time') ?? clip.lines[clip.lines.length - 1];
  return line?.caption ?? '';
}

export default async function Home() {
  const clips = await listClips();
  const featured = clips[0];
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
          <CallForm />
        </section>

        <section className="section" aria-labelledby="latest">
          <h2 className="label" id="latest">
            Latest match
          </h2>
          {featured ? (
            <ClipView clip={featured} embedded />
          ) : (
            <p className="empty">No matches called yet. Paste an address above, or pick a trending pool, to call the first one.</p>
          )}
        </section>

        {clips.length > 1 ? (
          <section className="section" aria-labelledby="more">
            <h2 className="label" id="more">
              More matches
            </h2>
            <ul className="results">
              {clips.slice(1).map((c) => (
                <li key={c.id}>
                  <Link className="result" href={`/clip/${c.id}`}>
                    <span className="result-name">{c.token.symbol}</span>
                    <span className="result-line">{closingLine(c)}</span>
                    <span className="result-meta">
                      {c.pool.dex} · {new Date(c.window.to * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC · {c.lines.length} lines
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
      <SiteFooter />
    </>
  );
}
