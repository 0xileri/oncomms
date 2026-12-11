'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { keepClaim } from './claim';
import { shownName } from './site';

interface Trending {
  address: string;
  name: string;
  dex: string;
  volumeUsd1h: number;
  change1h: number;
}

const MINUTES = [5, 15, 30, 60];

function compactUsd(n: number): string {
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
}

/** The form that starts a clip. `dailyLimit` is how many new clips one visitor may start in a day, when the page knows it. */
export function CallForm({ dailyLimit }: { dailyLimit?: number }) {
  const router = useRouter();
  const [address, setAddress] = useState('');
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [trending, setTrending] = useState<Trending[] | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/trending')
      .then((r) => r.json())
      .then((b: { pools?: Trending[] }) => {
        if (live) setTrending(b.pools ?? []);
      })
      .catch(() => {
        if (live) setTrending([]);
      });
    return () => {
      live = false;
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: address.trim(), minutes }),
      });
      const body = (await res.json()) as { id?: string; claim?: string; error?: string };
      if (!res.ok || !body.id) {
        setError(body.error ?? 'That did not work. Try again.');
        setBusy(false);
        return;
      }
      keepClaim(body.id, body.claim);
      router.push(`/clip/${body.id}`);
    } catch {
      setError('The server did not answer. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className="call">
      <form onSubmit={submit} className="call-form">
        <label className="field-label" htmlFor="call-address">
          Token mint or pool address
        </label>
        <input
          id="call-address"
          className="call-input"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Paste a Solana address"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          required
        />
        <select className="call-select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Window length">
          {MINUTES.map((m) => (
            <option key={m} value={m}>
              Last {m} min
            </option>
          ))}
        </select>
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? 'Starting…' : 'Call the match'}
        </button>
      </form>
      <p className="call-status error" role="alert">
        {error}
      </p>
      <p className="hint">
        The address is the long string on the token&rsquo;s page on a Solana explorer or DEX. Give a token and the clip covers its most liquid pool; give a pool to choose
        one yourself.{dailyLimit ? ` You can call ${dailyLimit} new ${dailyLimit === 1 ? 'match' : 'matches'} a day.` : ''}
      </p>
      {trending === null || trending.length > 0 ? (
        <div className="trending">
          <p className="label label-live" id="trending-label">
            Trending on Solana now
          </p>
          <p className="trending-note">
            These are only the pools trending this hour, as shortcuts. <strong>Any Solana token works</strong>: paste its address above.
          </p>
          <div className="trending-row" role="group" aria-labelledby="trending-label" aria-busy={trending === null}>
            {trending === null
              ? [0, 1, 2, 3].map((i) => <span key={i} className="chip chip-ghost" aria-hidden="true" />)
              : trending.map((p) => (
                  <button key={p.address} type="button" className="chip" aria-pressed={p.address === address} onClick={() => setAddress(p.address)}>
                    <strong>{shownName(p.name, 32)}</strong>
                    {/* The DEX tells apart two pools of the same pair. */}
                    {p.dex ? <span className="chip-num chip-dim">{shownName(p.dex, 20)}</span> : null}
                    <span className={`chip-num ${p.change1h >= 0 ? 'up' : 'down'}`}>
                      {p.change1h >= 0 ? '+' : ''}
                      {p.change1h.toFixed(1)}%
                    </span>
                    <span className="chip-num chip-dim">{compactUsd(p.volumeUsd1h)} / 1h</span>
                  </button>
                ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
