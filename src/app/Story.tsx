'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { captionParts, clamp01, easeOut, useReducedMotion } from './motion';
import type { StageMatch } from './stage-data';

const COLS = 24;
const ROWS = 12;
const HEX = '0123456789abcdef';

/** A repeatable number in [0, 1) for a position, so the field of trades looks the same on every visit. */
function noise(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const LABELS: Record<string, string> = {
  kickoff: 'Kick-off',
  full_time: 'Full time',
  crowd: 'Crowd',
  big_buy: 'Big buy',
  big_sell: 'Big sell',
  new_high: 'New high',
  new_low: 'New low',
  buy_run: 'Buy run',
  sell_run: 'Sell run',
  pressure_flip: 'Flip',
  dominant_wallet: 'One wallet',
  liquidity_add: 'Liquidity in',
  liquidity_remove: 'Liquidity out',
  lp_burn: 'LP burn',
  comeback: 'Comeback',
  quiet: 'Quiet',
};

function short(sig: string): string {
  return `${sig.slice(0, 4)}…${sig.slice(-4)}`;
}

const STEPS = [
  {
    title: 'The trades',
    text: (m: StageMatch, trades: number) =>
      `Every trade in the window comes from the CoinGecko API: ${trades.toLocaleString('en-US')} of them in this ${m.symbol} match, each with its wallet and its transaction.`,
  },
  {
    title: 'The moments',
    text: () =>
      'One pass over the trades finds what a chart does not show: the biggest buy, the new low, one wallet making a quarter of all the trades. The same trades always give the same moments.',
  },
  {
    title: 'The call',
    text: () => 'A model writes one line per moment. Code then checks every number in it against the trades, and a line that fails never reaches the voice.',
  },
  {
    title: 'The receipt',
    text: () => 'The trades and the moments are hashed and written to Solana mainnet. One command checks the whole clip again, from your own machine.',
  },
];

/**
 * How a match is called, as the visitor scrolls: the trades arrive, the
 * moments stand out, the lines are written from them, and the hashes are
 * sealed on Solana. Every figure and hash is the sample's own.
 */
export function Story({ m, trades }: { m: StageMatch; trades: number }) {
  const root = useRef<HTMLElement | null>(null);
  const count = useRef<HTMLSpanElement | null>(null);
  const hashes = useRef<(HTMLSpanElement | null)[]>([]);
  const [step, setStep] = useState(0);
  const reduced = useReducedMotion();

  const dots = useMemo(() => {
    const out: { buy: boolean; d: number; x: number; y: number }[] = [];
    for (let i = 0; i < COLS * ROWS; i++) {
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      const bar = m.bars[Math.min(m.bars.length - 1, Math.floor((col / COLS) * m.bars.length))];
      const share = bar && bar[7] >= 0 ? bar[7] : 0.5;
      out.push({ buy: noise(i) < share, d: (col / COLS) * 0.7 + noise(i + 999) * 0.3, x: col, y: row });
    }
    return out;
  }, [m]);

  // Each moment sits on one dot of the field: its column is when it happened, its row how high the price was.
  const marks = useMemo(() => {
    const prices = m.lines.map((l) => l.price);
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    const span = m.window.to - m.window.from || 1;
    return m.lines.map((l, i) => {
      const col = Math.round(((l.ts - m.window.from) / span) * (COLS - 1));
      const row = Math.round((hi > lo ? 1 - (l.price - lo) / (hi - lo) : 0.5) * (ROWS - 1));
      return { i, label: LABELS[l.type] ?? l.type, col, row, cell: row * COLS + col, loud: i === m.loudest };
    });
  }, [m]);

  // The lines shown in the third step: the loudest one, with the trade lines around it.
  const calls = useMemo(() => {
    const withTrade = m.lines.map((l, i) => ({ ...l, i })).filter((l) => l.sig);
    const at = Math.max(0, withTrade.findIndex((l) => l.i === m.loudest));
    return withTrade.slice(Math.max(0, at - 1), Math.max(0, at - 1) + 3);
  }, [m]);

  const sealed = [m.hashes.record, m.hashes.events];

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const show = (s: number[], p: number) => {
      s.forEach((v, i) => el.style.setProperty(`--p${i}`, v.toFixed(3)));
      if (count.current) count.current.textContent = Math.round(trades * easeOut(s[0]!)).toLocaleString('en-US');
      sealed.forEach((h, i) => {
        const span = hashes.current[i];
        if (!span) return;
        const settled = Math.floor(clamp01(s[3]! * 1.4 - i * 0.15) * h.length);
        let text = h.slice(0, settled);
        for (let k = settled; k < h.length; k++) text += HEX[Math.floor(Math.random() * 16)];
        span.textContent = text;
      });
      setStep(Math.min(3, Math.floor(p * 4)));
    };
    if (reduced) {
      show([1, 1, 1, 1], 0.99);
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const run = Math.max(1, r.height - window.innerHeight);
      const p = clamp01(-r.top / run);
      // Each step plays out within its quarter of the scroll, and holds a little before the next.
      show([0, 1, 2, 3].map((i) => clamp01((p - i * 0.25) / 0.2)), p);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      cancelAnimationFrame(frame);
    };
    // The hashes are part of the match, which does not change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, trades, m]);

  const keyCells = new Set(marks.map((k) => k.cell));

  return (
    <section ref={root} className={`story${reduced ? ' is-static' : ''}`} aria-labelledby="story-title" data-step={step}>
      <div className="story-sticky">
        <div className="story-copy">
          <p className="label" id="story-title">
            How a match is called
          </p>
          <ol className="story-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className={`story-step${i === step ? ' is-on' : ''}${i < step ? ' is-done' : ''}`}>
                <span className="story-num" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span className="story-step-body">
                  <span className="story-step-title">{s.title}</span>
                  <span className="story-step-text">{s.text(m, trades)}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="story-stage">
          <div className="story-panel story-trades" aria-hidden="true">
            <div className="story-field">
              <div className="story-grid">
                {dots.map((d, i) => (
                  <i key={i} className={`story-dot${d.buy ? ' is-buy' : ' is-sell'}${keyCells.has(i) ? ' is-key' : ''}`} style={{ ['--d' as string]: d.d.toFixed(3) }} />
                ))}
              </div>
              {marks.map((k) => (
                <span
                  key={k.i}
                  className={`story-mark${k.loud ? ' is-loud' : ''}${k.col > COLS * 0.6 ? ' is-left' : ''}`}
                  style={{ left: `${((k.col + 0.5) / COLS) * 100}%`, top: `${((k.row + 0.5) / ROWS) * 100}%`, ['--k' as string]: (k.i / Math.max(1, marks.length - 1)).toFixed(3) }}
                >
                  <b>{k.label}</b>
                </span>
              ))}
            </div>
            <p className="story-count">
              <span ref={count} className="story-count-n">
                0
              </span>{' '}
              trades · {m.symbol} / {m.counter}
            </p>
          </div>

          <div className="story-panel story-calls">
            {calls.map((l, n) => (
              <figure key={l.i} className={`story-call${l.i === m.loudest ? ' is-loud' : ''}`} style={{ ['--n' as string]: n }}>
                <span className="story-wave" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <blockquote>
                  {captionParts(l.caption).map((p, i) => (p.num ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
                </blockquote>
                {l.sig ? (
                  <a className="story-tx" href={`https://solscan.io/tx/${l.sig}`} target="_blank" rel="noreferrer">
                    tx <span className="mono">{short(l.sig)}</span> ↗<span className="sr-only"> (opens Solscan in a new tab)</span>
                  </a>
                ) : null}
              </figure>
            ))}
          </div>

          <div className="story-panel story-seal">
            <div className="story-ticket">
              <p className="story-ticket-head">
                <span>Match report</span>
                <span>Solana {m.report?.cluster === 'devnet' ? 'devnet' : 'mainnet'}</span>
              </p>
              <dl>
                <dt>Trade record</dt>
                <dd>
                  <span className="mono" ref={(n) => void (hashes.current[0] = n)}>
                    {sealed[0]}
                  </span>
                </dd>
                <dt>Event list</dt>
                <dd>
                  <span className="mono" ref={(n) => void (hashes.current[1] = n)}>
                    {sealed[1]}
                  </span>
                </dd>
                {m.report ? (
                  <>
                    <dt>Memo transaction</dt>
                    <dd>
                      <a className="link mono" href={`https://solscan.io/tx/${m.report.signature}${m.report.cluster === 'devnet' ? '?cluster=devnet' : ''}`} target="_blank" rel="noreferrer">
                        {short(m.report.signature)} ↗<span className="sr-only"> (opens Solscan in a new tab)</span>
                      </a>
                    </dd>
                  </>
                ) : null}
              </dl>
              <p className="story-cmd mono">
                <span aria-hidden="true">$ </span>npm run verify -- {m.id}
              </p>
              <span className="story-stamp" aria-hidden="true">
                Verified
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
