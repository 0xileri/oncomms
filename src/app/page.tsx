import Link from 'next/link';
import { listClips } from '../server/store';
import { CallForm } from './CallForm';
import { ClipView } from './clip/[id]/ClipView';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const clips = await listClips();
  const featured = clips[0];
  return (
    <main className="wrap">
      <header className="top">
        <Link className="brand" href="/">
          ON COMMS
        </Link>
        <span className="tagline">Every token has a match. On Comms calls it.</span>
      </header>
      <CallForm />
      {featured ? (
        <>
          <h2>Latest match</h2>
          <ClipView clip={featured} />
        </>
      ) : null}
      {clips.length > 1 ? (
        <>
          <h2>More matches</h2>
          <div className="cards">
            {clips.slice(1).map((c) => (
              <Link key={c.id} className="card" href={`/clip/${c.id}`}>
                <strong>{c.token.symbol}</strong>
                <span className="sub">
                  {c.pool.dex} · {new Date(c.window.to * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC · {c.lines.length} lines
                </span>
              </Link>
            ))}
          </div>
        </>
      ) : null}
      <footer className="foot">
        <span>Every line is a real onchain event. Click one to open its transaction.</span>
        <span>Data by CoinGecko API</span>
      </footer>
    </main>
  );
}
