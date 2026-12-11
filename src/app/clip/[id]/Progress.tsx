'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

interface Status {
  stage: string;
  message: string;
  createdAt: number;
}

const STEPS: [string, string][] = [
  ['recording', 'Fetch the trades from CoinGecko'],
  ['detecting', 'Find the moments that matter'],
  ['writing', 'Write the commentary and check every number'],
  ['voicing', 'Record the voice'],
];

/** Shown while a clip is being made. Reloads the page once it can be played. */
export function Progress({ id, initial }: { id: string; initial: Status }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    let live = true;
    const tick = async () => {
      try {
        const res = await fetch(`/api/clips/${id}/status`, { cache: 'no-store' });
        if (!res.ok || !live) return;
        const next = (await res.json()) as Status;
        setStatus(next);
        if (next.stage === 'reporting' || next.stage === 'rendering' || next.stage === 'done') router.refresh();
      } catch {
        // Try again on the next tick.
      }
    };
    const poll = setInterval(tick, 2000);
    const clock = setInterval(() => setElapsed(Math.max(0, Math.floor(Date.now() / 1000) - initial.createdAt)), 1000);
    return () => {
      live = false;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [id, initial.createdAt, router]);

  if (status.stage === 'failed') {
    return (
      <section className="notice">
        <p className="label">Full time</p>
        <h1 className="notice-title">No clip this time</h1>
        <p className="error" role="alert">
          {status.message}
        </p>
        <Link className="btn btn-primary" href="/">
          Try another
        </Link>
      </section>
    );
  }

  const at = STEPS.findIndex(([stage]) => stage === status.stage);
  return (
    <section className="notice">
      <p className="label label-live">On air</p>
      <h1 className="notice-title">Calling the match…</h1>
      <p className="sub">
        {status.message} · {elapsed}s
      </p>
      <ol className="steps">
        {STEPS.map(([stage, label], i) => (
          <li key={stage} className={i < at ? 'step done' : i === at ? 'step on' : 'step'} aria-current={i === at ? 'step' : undefined}>
            {label}
          </li>
        ))}
      </ol>
      <p className="sub">This usually takes under a minute. The page opens the clip by itself.</p>
    </section>
  );
}
