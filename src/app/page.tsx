import type { Metadata } from 'next';
import Link from 'next/link';
import type { ClipData } from '../core/clip-types';
import { PER_VISITOR_LIMIT } from '../server/limits';
import { featuredClip, getClip, listClips, sampleIds } from '../server/store';
import { Broadcast } from './Broadcast';
import { CallForm } from './CallForm';
import { SiteFooter, SiteHeader } from './Chrome';
import { ClipView } from './clip/[id]/ClipView';
import { clipFacts } from './clip-facts';
import { Reveals } from './Reveals';
import { stageMatch } from './stage-data';
import { Story } from './Story';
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

/** The order the samples play in on the home page: a pump, a comeback, then a collapse. */
const REPLAY_ORDER = ['pump-qepe', 'comeback-rumors', 'collapse-cat'];

/** The line that sums a clip up: its full-time call, or its last line. */
function closingLine(clip: ClipData): string {
  const line = clip.lines.find((l) => l.type === 'full_time') ?? clip.lines[clip.lines.length - 1];
  return line?.caption ?? '';
}

/** The match's price as a small line, drawn when its row comes into view. */
function Spark({ clip }: { clip: ClipData }) {
  const closes = clip.bars.map((b) => b.c).filter((c) => c > 0);
  if (closes.length < 2) return <span className="spark" aria-hidden="true" />;
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const points = closes.map((c, i) => `${((i / (closes.length - 1)) * 120).toFixed(1)},${(30 - ((c - lo) / (hi - lo || 1)) * 28).toFixed(1)}`).join(' ');
  const up = closes[closes.length - 1]! >= closes[0]!;
  return (
    <svg className={`spark ${up ? 'is-up' : 'is-down'}`} viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <polyline points={points} pathLength={1} />
    </svg>
  );
}

/** A broadcast ticker of the latest calls. The second copy is only there to make the loop seamless. */
function Ticker({ clips }: { clips: ClipData[] }) {
  if (clips.length === 0) return null;
  const items = (copy: boolean) =>
    clips.map((c) => (
      <li key={`${copy ? 'b' : 'a'}-${c.id}`} aria-hidden={copy ? true : undefined}>
        <Link href={`/clip/${c.id}`} tabIndex={copy ? -1 : undefined}>
          <b>{shownName(c.token.symbol)}</b>
          <span>{closingLine(c)}</span>
        </Link>
      </li>
    ));
  return (
    <nav className="ticker" aria-label="Latest calls">
      <span className="ticker-tag">On air</span>
      <div className="ticker-view">
        <ul className="ticker-track" style={{ ['--dur' as string]: `${Math.max(30, clips.length * 9)}s` }}>
          {items(false)}
          {items(true)}
        </ul>
      </div>
    </nav>
  );
}

export default async function Home() {
  // The top slot is a shipped sample (or the clip FEATURED_CLIP names), so a visitor's call cannot take it.
  const [featured, clips, samples] = await Promise.all([featuredClip(), listClips(), sampleIds()]);
  const others = clips.filter((c) => c.id !== featured?.id);
  const ordered = [...samples].sort((a, b) => (REPLAY_ORDER.indexOf(a) + 1 || 99) - (REPLAY_ORDER.indexOf(b) + 1 || 99));
  const replays = (await Promise.all(ordered.map((id) => getClip(id)))).filter((c): c is ClipData => c !== null && c.lines.length > 0).map(stageMatch);
  const facts = featured ? await clipFacts(featured.id) : null;
  return (
    <>
      <SiteHeader />
      <Ticker clips={clips} />
      <main id="main" className="wrap">
        <section className={`hero${replays.length > 0 ? ' hero-split' : ''}`}>
          <div className="hero-copy">
            <p className="label rise" style={{ ['--i' as string]: 0 }}>
              Solana tokens, called like football
            </p>
            <h1 className="hero-title">
              <span className="rise" style={{ ['--i' as string]: 1 }}>
                Every token
              </span>{' '}
              <span className="rise" style={{ ['--i' as string]: 2 }}>
                has a match.
              </span>{' '}
              <em className="rise" style={{ ['--i' as string]: 3 }}>
                Hear it called.
              </em>
            </h1>
            <p className="lede rise" style={{ ['--i' as string]: 4 }}>
              Paste a Solana token or pool. You get a voiced commentary clip of its last minutes of trading, and <strong>every line links to the transaction behind it</strong>.
            </p>
          </div>
          {replays.length > 0 ? (
            <div className="hero-stage rise" style={{ ['--i' as string]: 2 }}>
              <Broadcast matches={replays} />
            </div>
          ) : null}
          <div className="hero-call rise" style={{ ['--i' as string]: 5 }}>
            <CallForm dailyLimit={PER_VISITOR_LIMIT} />
          </div>
        </section>

        {featured && facts ? <Story m={stageMatch(featured)} trades={facts.trades} /> : null}

        {featured ? (
          <section className="section" aria-labelledby="featured" data-reveal>
            <h2 className="label" id="featured">
              Featured match, with sound
            </h2>
            <ClipView clip={featured} facts={facts} embedded site={siteHost(SITE_URL)} origin={SITE_URL} repo={repoLink({ REPO_PUBLIC: process.env.REPO_PUBLIC })} />
          </section>
        ) : null}

        <section className="section" aria-labelledby="latest">
          <h2 className="label" id="latest" data-reveal>
            Latest matches
          </h2>
          {others.length > 0 ? (
            <ul className="results">
              {others.map((c, i) => (
                <li key={c.id} data-reveal style={{ ['--i' as string]: Math.min(i, 8) }}>
                  <Link className="result" href={`/clip/${c.id}`}>
                    <span className="result-name">{shownName(c.token.symbol)}</span>
                    <span className="result-line">{closingLine(c)}</span>
                    <Spark clip={c} />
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
      <Reveals />
    </>
  );
}
