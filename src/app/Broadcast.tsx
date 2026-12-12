'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { captionParts, clamp01, easeOut, useClock, useOnScreen, useReducedMotion } from './motion';
import type { StageMatch } from './stage-data';

const INTRO = 1.1;
const SLOT = 3.1;
const OUTRO = 1.8;
const W = 400;
const H = 210;

function utc(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

function short(sig: string): string {
  return `${sig.slice(0, 4)}…${sig.slice(-4)}`;
}

function lengthOf(m: StageMatch): number {
  return INTRO + m.lines.length * SLOT + OUTRO;
}

/** Where one match's replay is at a moment of its own time. */
function frameOf(m: StageMatch, t: number) {
  const n = m.lines.length;
  const intro = clamp01(t / INTRO);
  const after = t - INTRO;
  const line = after < 0 ? -1 : Math.min(n - 1, Math.floor(after / SLOT));
  const u = line < 0 ? 0 : clamp01((after - line * SLOT) / SLOT);
  const outro = clamp01((after - n * SLOT) / OUTRO);
  // The chart travels to the line's moment in the first part of its slot and waits there while it is called.
  const prevTs = line <= 0 ? m.window.from : m.lines[line - 1]!.ts;
  let wt = line < 0 ? m.window.from : prevTs + (m.lines[line]!.ts - prevTs) * easeOut(u / 0.42);
  if (outro > 0) wt = m.lines[n - 1]!.ts + (m.window.to - m.lines[n - 1]!.ts) * easeOut(outro);
  wt = Math.max(m.window.from, Math.min(m.window.to, wt));
  return { intro, line, u, outro, wt, landed: u >= 0.42 };
}

function Chart({ m, wt, reached }: { m: StageMatch; wt: number; reached: number }) {
  const scale = useMemo(() => {
    const lows = m.bars.map((b) => b[3]).filter((v) => v > 0);
    const highs = m.bars.map((b) => b[2]);
    const lo = Math.min(...lows);
    const hi = Math.max(...highs);
    const pad = (hi - lo) * 0.08 || hi * 0.05 || 1;
    const span = m.window.to - m.window.from || 1;
    return {
      x: (ts: number) => ((ts - m.window.from) / span) * W,
      y: (p: number) => H - ((p - (lo - pad)) / (hi - lo + 2 * pad)) * H,
      bw: Math.max(1.2, (W / Math.max(1, m.bars.length)) * 0.62),
    };
  }, [m]);
  const shown = m.bars.filter((b) => b[0] <= wt);
  const head = scale.x(wt);
  return (
    <svg className="bc-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} className="bc-grid" />
      ))}
      {shown.map((b) => {
        const up = b[4] >= b[1];
        const x = scale.x(b[0]);
        const top = scale.y(Math.max(b[1], b[4]));
        const bottom = scale.y(Math.min(b[1], b[4]));
        return (
          <g key={b[0]} className={`bc-candle ${up ? 'is-up' : 'is-down'}`}>
            <line x1={x} x2={x} y1={scale.y(b[2])} y2={scale.y(b[3])} />
            <rect x={x - scale.bw / 2} y={top} width={scale.bw} height={Math.max(1, bottom - top)} />
          </g>
        );
      })}
      <line className="bc-head" x1={head} x2={head} y1="0" y2={H} />
      {m.lines.slice(0, reached).map((l, i) => (
        <g key={i} className={`bc-mark${i === m.loudest ? ' is-loud' : ''}`} transform={`translate(${scale.x(l.ts)} ${scale.y(l.price)})`}>
          <circle r={i === m.loudest ? 7 : 4.5} />
        </g>
      ))}
    </svg>
  );
}

/**
 * A silent replay of the sample matches, drawn from their own data: the chart
 * draws itself, the clock runs, the crowd count moves, and each line arrives
 * with the transaction it was written from.
 */
export function Broadcast({ matches }: { matches: StageMatch[] }) {
  const reduced = useReducedMotion();
  const [ref, onScreen] = useOnScreen<HTMLDivElement>();
  const [paused, setPaused] = useState(false);
  const [pick, setPick] = useState<{ index: number; at: number } | null>(null);
  const clock = useClock(onScreen && !paused && !reduced);

  // Which match is on, and how far into it: the replays follow each other in a loop.
  const total = matches.reduce((n, m) => n + lengthOf(m), 0);
  let t = total > 0 ? clock % total : 0;
  let index = 0;
  while (index < matches.length - 1 && t >= lengthOf(matches[index]!)) {
    t -= lengthOf(matches[index]!);
    index++;
  }
  if (pick) {
    // A match picked by hand plays from its start.
    let since = clock - pick.at;
    index = pick.index;
    while (since >= lengthOf(matches[index]!)) {
      since -= lengthOf(matches[index]!);
      index = (index + 1) % matches.length;
    }
    t = since;
  }
  const m = matches[index];

  useEffect(() => {
    if (pick && clock - pick.at > 600) setPick(null);
  }, [clock, pick]);

  if (!m) return null;
  // With less motion: the loudest moment of the first match, standing still.
  const f = reduced ? { intro: 1, line: m.loudest, u: 1, outro: 0, wt: m.lines[m.loudest]?.ts ?? m.window.to, landed: true } : frameOf(m, t);
  const line = f.line >= 0 ? m.lines[f.line] : undefined;
  const loud = f.line === m.loudest;
  const reached = f.outro > 0 ? m.lines.length : f.line + (f.landed ? 1 : 0);
  const bar = [...m.bars].reverse().find((b) => b[0] <= f.wt) ?? m.bars[0];
  const buyers = bar?.[5] ?? 0;
  const sellers = bar?.[6] ?? 0;
  const share = buyers + sellers > 0 ? buyers / (buyers + sellers) : 0.5;
  const first = m.bars[0]?.[1] ?? 0;
  const move = first > 0 && bar ? ((bar[4] - first) / first) * 100 : 0;

  return (
    <div ref={ref} className={`bc${loud && f.landed ? ' is-shout' : ''}`}>
      <p className="sr-only">
        Silent replays of the sample matches, drawn from their trade data. Each one has a page where it plays with sound.
      </p>
      <div className="bc-screen" aria-hidden="true">
        <div className="bc-top">
          <span className="bc-live">Replay</span>
          <span className="bc-fixture">
            {m.symbol} <span className="bc-dim">/ {m.counter}</span>
          </span>
          <span className="bc-clock">{utc(f.wt)} UTC</span>
        </div>
        <div className="bc-score">
          <span className="bc-team is-buy">
            <b>{buyers.toLocaleString('en-US')}</b> buying
          </span>
          <span className="bc-meter">
            <span style={{ width: `${(share * 100).toFixed(1)}%` }} />
          </span>
          <span className="bc-team is-sell">
            selling <b>{sellers.toLocaleString('en-US')}</b>
          </span>
        </div>
        <div className="bc-pitch">
          <Chart m={m} wt={f.wt} reached={reached} />
          <span className={`bc-move ${move >= 0 ? 'is-up' : 'is-down'}`}>
            {move >= 0 ? '▲' : '▼'} {Math.abs(move).toFixed(1)}%
          </span>
          {f.intro < 1 || f.line < 0 ? (
            <div className="bc-card" key={`intro-${m.id}`}>
              <span className="bc-kicker">Match replay · {m.dex}</span>
              <span className="bc-title">
                ${m.symbol} <em>on comms</em>
              </span>
            </div>
          ) : null}
        </div>
        <div className="bc-lower">
          {line ? (
            <p className={`bc-caption${loud ? ' is-loud' : ''}`} key={`${m.id}-${f.line}`}>
              {captionParts(line.caption).map((p, i) =>
                p.num ? (
                  <mark key={i} style={{ animationDelay: `${0.18 + i * 0.03}s` }}>
                    {p.text}
                  </mark>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )}
            </p>
          ) : (
            <p className="bc-caption is-wait">Kick-off is coming…</p>
          )}
        </div>
      </div>
      <div className="bc-foot">
        {line?.sig ? (
          <a className="bc-tx" key={`${m.id}-${f.line}-tx`} href={`https://solscan.io/tx/${line.sig}`} target="_blank" rel="noreferrer">
            <span className="bc-tx-label">This line&rsquo;s trade</span> <span className="mono">{short(line.sig)}</span> <span aria-hidden="true">↗</span>
            <span className="sr-only"> (opens Solscan in a new tab)</span>
          </a>
        ) : (
          <span className="bc-tx is-none">{line ? 'Counted across the whole window' : 'Every line links to the trade behind it'}</span>
        )}
        <span className="bc-controls">
          <span className="bc-dots" role="group" aria-label="Pick a match">
            {matches.map((x, i) => (
              <button
                key={x.id}
                type="button"
                className="bc-dot"
                aria-pressed={i === index}
                aria-label={`Replay ${x.symbol}`}
                onClick={() => {
                  setPick({ index: i, at: clock });
                  setPaused(false);
                }}
              />
            ))}
          </span>
          {reduced ? null : (
            <button type="button" className="bc-btn" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>
              {paused ? 'Play' : 'Pause'}
            </button>
          )}
          <Link className="bc-btn is-strong" href={`/clip/${m.id}`}>
            With sound →
          </Link>
        </span>
      </div>
    </div>
  );
}
