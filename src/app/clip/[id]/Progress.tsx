'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { keepClaim } from '../../claim';
import { opensClip } from '../../site';

interface Status {
  stage: string;
  message: string;
  createdAt: number;
  /** What the visitor asked for, so a failed clip can be tried again. */
  input?: { address: string; minutes: number };
}

const STEPS: [string, string][] = [
  ['recording', 'Fetch the trades from CoinGecko'],
  ['detecting', 'Find the moments that matter'],
  ['writing', 'Write the commentary and check every number'],
  ['voicing', 'Record the voice'],
  ['reporting', 'Write the match report to Solana'],
];

/** How many "no such clip" answers in a row mean the clip is gone. */
const MAX_GONE = 3;
/** How many unanswered requests in a row before the page says so. It keeps trying after that. */
const MAX_SILENT = 5;

/** Shown while a clip is being made. Reloads the page once it can be played. */
export function Progress({ id, initial }: { id: string; initial: Status }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [elapsed, setElapsed] = useState(0);
  const [trouble, setTrouble] = useState<'' | 'gone' | 'silent'>('');
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');

  useEffect(() => {
    let live = true;
    let gone = 0;
    let silent = 0;
    let reporting = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/clips/${id}/status`, { cache: 'no-store' });
        if (!live) return;
        if (res.status === 404) {
          silent = 0;
          if (++gone >= MAX_GONE) {
            setTrouble('gone');
            return;
          }
        } else if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        } else {
          const next = (await res.json()) as Status;
          if (!live) return;
          gone = 0;
          silent = 0;
          setTrouble('');
          setStatus(next);
          // Nothing more will happen to a failed clip.
          if (next.stage === 'failed') return;
          // The clip is saved a moment before its match report. Opening it at once would show it without the report.
          if (next.stage === 'reporting') reporting++;
          if (opensClip(next.stage, reporting)) router.refresh();
        }
      } catch {
        if (!live) return;
        if (++silent >= MAX_SILENT) setTrouble('silent');
      }
      timer = setTimeout(tick, 2000);
    };
    timer = setTimeout(tick, 2000);
    const clock = setInterval(() => setElapsed(Math.max(0, Math.floor(Date.now() / 1000) - initial.createdAt)), 1000);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      clearInterval(clock);
    };
  }, [id, initial.createdAt, router]);

  /** Ask for the same token and window again. */
  const retry = async () => {
    const input = status.input;
    if (!input || retrying) return;
    setRetrying(true);
    setRetryError('');
    try {
      const res = await fetch('/api/clips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: input.address, minutes: input.minutes }),
      });
      const body = (await res.json()) as { id?: string; claim?: string; error?: string };
      if (!res.ok || !body.id) {
        setRetryError(body.error ?? 'That did not work. Try again.');
      } else if (body.id === id) {
        setRetryError('This match was tried a moment ago, so the site gave the same answer back. Wait a few minutes, then try again.');
      } else {
        keepClaim(body.id, body.claim);
        router.push(`/clip/${body.id}`);
        return;
      }
    } catch {
      setRetryError('The server did not answer. Try again.');
    }
    setRetrying(false);
  };

  if (trouble === 'gone') {
    return (
      <section className="notice">
        <p className="label">Full time</p>
        <h1 className="notice-title">This clip is gone</h1>
        <p className="error" role="alert">
          The site no longer has this clip. Call the match again.
        </p>
        <Link className="btn btn-primary" href="/">
          Call a match
        </Link>
      </section>
    );
  }

  if (status.stage === 'failed') {
    const canRetry = status.input !== undefined && status.input.minutes > 0;
    return (
      <section className="notice">
        <p className="label">Full time</p>
        <h1 className="notice-title">No clip this time</h1>
        <p className="error" role="alert">
          {status.message}
        </p>
        <div className="notice-actions">
          {canRetry ? (
            <button type="button" className="btn btn-primary" onClick={retry} disabled={retrying}>
              {retrying ? 'Starting…' : 'Try again'}
            </button>
          ) : null}
          <Link className={canRetry ? 'btn' : 'btn btn-primary'} href="/">
            Try another
          </Link>
        </div>
        {canRetry ? <p className="sub notice-note">Try again makes a new clip of the same token and window length, ending now.</p> : null}
        <p className="error notice-note" role="alert">
          {retryError}
        </p>
      </section>
    );
  }

  const at = STEPS.findIndex(([stage]) => stage === status.stage);
  return (
    <section className="notice">
      <p className="label label-live">On air</p>
      <h1 className="notice-title">Calling the match…</h1>
      <p className="sub">
        <span role="status">{status.message}</span> · <span aria-hidden="true">{elapsed}s</span>
      </p>
      {trouble === 'silent' ? (
        <p className="error" role="alert">
          The server is not answering. Still trying.
        </p>
      ) : null}
      <ol className="steps">
        {STEPS.map(([stage, label], i) => (
          <li key={stage} className={i < at ? 'step done' : i === at ? 'step on' : 'step'} aria-current={i === at ? 'step' : undefined}>
            {label}
          </li>
        ))}
      </ol>
      <p className="sub">
        Once it starts, a clip can usually be played in under a minute. Clips are made one at a time, so it takes longer when others are ahead. The page opens the clip by
        itself.
      </p>
    </section>
  );
}
