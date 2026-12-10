'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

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

export function CallForm() {
  const router = useRouter();
  const [address, setAddress] = useState('');
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [trending, setTrending] = useState<Trending[]>([]);

  useEffect(() => {
    let live = true;
    fetch('/api/trending')
      .then((r) => r.json())
      .then((b: { pools?: Trending[] }) => {
        if (live) setTrending(b.pools ?? []);
      })
      .catch(() => {});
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
      const body = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !body.id) {
        setError(body.error ?? 'That did not work. Try again.');
        setBusy(false);
        return;
      }
      router.push(`/clip/${body.id}`);
    } catch {
      setError('The server did not answer. Try again.');
      setBusy(false);
    }
  };

  return (
    <section className="call">
      <h1>Call the match</h1>
      <p className="sub">Paste a Solana token or pool address. You get a voiced clip of its last minutes of trading, with every line linked to its transaction.</p>
      <form onSubmit={submit} className="call-form">
        <input
          className="call-input"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Token mint or pool address"
          spellCheck={false}
          autoComplete="off"
          aria-label="Token mint or pool address"
          required
        />
        <select className="call-select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Window length">
          {MINUTES.map((m) => (
            <option key={m} value={m}>
              Last {m} min
            </option>
          ))}
        </select>
        <button className="call-button" type="submit" disabled={busy}>
          {busy ? 'Starting…' : 'Call the match'}
        </button>
      </form>
      {error ? (
        <p className="call-error" role="alert">
          {error}
        </p>
      ) : null}
      {trending.length > 0 ? (
        <div className="trending">
          <span className="trending-label">Trending on Solana now</span>
          {trending.map((p) => (
            <button key={p.address} type="button" className={`chip${p.address === address ? ' on' : ''}`} onClick={() => setAddress(p.address)}>
              <strong>{p.name}</strong>
              <span className={p.change1h >= 0 ? 'up' : 'down'}>
                {p.change1h >= 0 ? '+' : ''}
                {p.change1h.toFixed(1)}%
              </span>
              <span className="chip-dim">{compactUsd(p.volumeUsd1h)} / 1h</span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
