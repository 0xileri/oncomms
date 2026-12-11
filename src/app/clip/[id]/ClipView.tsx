'use client';

import { Player, Thumbnail, type PlayerRef } from '@remotion/player';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClipData } from '../../../core/clip-types';
import { Clip, FPS } from '../../../video/Clip';
import { Downloads } from './Downloads';
import { Share } from './Share';
import { SignClip } from './SignClip';

function utc(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

function short(sig: string): string {
  return sig.slice(0, 6) + '…' + sig.slice(-4);
}

/** Whether an event went the buyers' way, the sellers' way, or neither. */
function tone(type: string): string {
  if (/buy|high|comeback|liquidity_add|lp_burn/.test(type)) return ' buy';
  if (/sell|low|liquidity_remove/.test(type)) return ' sell';
  return '';
}

/** A clip: the player, its commentary line by line, and its match report. `embedded` is for the home page, where it sits under a heading. */
export function ClipView({ clip, startAt = 0, embedded = false }: { clip: ClipData; startAt?: number; embedded?: boolean }) {
  const Title = embedded ? 'h3' : 'h1';
  const Part = embedded ? 'h4' : 'h2';
  const player = useRef<PlayerRef>(null);
  const [time, setTime] = useState(startAt);
  const [origin, setOrigin] = useState('https://oncomms.up.railway.app');
  useEffect(() => setOrigin(window.location.origin), []);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const onFrame = (e: { detail: { frame: number } }) => setTime(e.detail.frame / FPS);
    p.addEventListener('frameupdate', onFrame);
    return () => p.removeEventListener('frameupdate', onFrame);
  }, []);

  // Before the first play, show the clip's biggest moment instead of an empty chart.
  const frames = Math.ceil(clip.durationSeconds * FPS);
  const loudest = clip.lines.reduce<(typeof clip.lines)[number] | undefined>((best, l) => {
    const caps = (x: string): number => x.replace(/[^A-Z]/g, '').length;
    return !best || caps(l.caption) > caps(best.caption) ? l : best;
  }, undefined);
  const posterFrame = Math.min(frames - 1, Math.round(((loudest?.start ?? 0) + 1.2) * FPS));
  const renderPoster = useCallback(
    () => (
      <Thumbnail
        component={Clip}
        inputProps={{ clip: { ...clip, audio: '' } }}
        frameToDisplay={posterFrame}
        durationInFrames={frames}
        fps={FPS}
        compositionWidth={1080}
        compositionHeight={1920}
        style={{ width: '100%', height: '100%' }}
      />
    ),
    [clip, posterFrame, frames],
  );

  let active = -1;
  clip.lines.forEach((l, i) => {
    if (time >= l.start - 0.05) active = i;
  });

  const seek = (seconds: number) => {
    const p = player.current;
    if (!p) return;
    p.seekTo(Math.round(seconds * FPS));
    p.play();
  };

  return (
    <div className="clip">
      <div className="clip-stage">
      <div className="player">
        <Player
          ref={player}
          component={Clip}
          inputProps={{ clip }}
          durationInFrames={Math.ceil(clip.durationSeconds * FPS)}
          fps={FPS}
          initialFrame={Math.min(Math.ceil(clip.durationSeconds * FPS) - 1, Math.max(0, Math.round(startAt * FPS)))}
          compositionWidth={1080}
          compositionHeight={1920}
          style={{ width: '100%', aspectRatio: '9 / 16' }}
          controls
          clickToPlay
          renderPoster={startAt > 0 ? undefined : renderPoster}
          showPosterWhenUnplayed={startAt <= 0}
          // The player focuses its play button when this is on. On the home page that
          // would start the tab order below the call form, so it is off there.
          spaceKeyToPlayOrPause={!embedded}
          acknowledgeRemotionLicense
        />
      </div>
      </div>
      <div>
        <Title className="fixture-name">{clip.token.symbol}</Title>
        <div className="fixture-meta">
          <p className="sub">
            {clip.pool.name} on {clip.pool.dex} · {new Date(clip.window.from * 1000).toISOString().slice(0, 10)}, {utc(clip.window.from)} to {utc(clip.window.to)} UTC
          </p>
          <p className="sub mono">
            Pool{' '}
            <a className="link" href={`https://solscan.io/account/${clip.pool.address}`} target="_blank" rel="noreferrer">
              {clip.pool.address}
            </a>
          </p>
        </div>

        <div className="actions" role="group" aria-label="Share or download this clip">
          <Share clip={clip} origin={origin} />
          <Downloads id={clip.id} />
        </div>

        <section className="clip-part">
          <Part className="label">The commentary, line by line</Part>
          <p className="hint part-hint">Pick a line to play the clip from there. Each tx link opens the trade behind that line on Solscan. Times are UTC.</p>
          <ol className="timeline">
            {clip.lines.map((l, i) => (
              <li key={l.eventId} className={`event${tone(l.type)}${i === active ? ' on' : ''}`} aria-current={i === active ? 'true' : undefined}>
                <span className="event-time">{utc(l.ts)}</span>
                <div className="event-body">
                  <button type="button" className="event-main" onClick={() => seek(l.start)} title="Play from this line">
                    <span className="event-type">{l.type.replace(/_/g, ' ').toUpperCase()}</span>
                    <span className="event-text">{l.caption}</span>
                  </button>
                  <div className="txs">
                    {l.sigs.length === 0 ? <span className="sub">Counted across every trade in the window</span> : null}
                    {l.sigs.map((s) => (
                      <a key={s} className="tx" href={`https://solscan.io/tx/${s}`} target="_blank" rel="noreferrer" aria-label={`Transaction ${short(s)} on Solscan`}>
                        tx {short(s)}
                      </a>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="clip-part">
          <Part className="label">Match report</Part>
          <p className="hint part-hint">
            The proof that this clip matches the trades. The trades and the list of moments are each reduced to a fingerprint (a hash) and written to Solana, so anyone can
            check that nothing was changed afterwards.
          </p>
          <dl className="report">
            <dt>Trade record hash (SHA-256)</dt>
            <dd>{clip.hashes.record}</dd>
            <dt>Event list hash (SHA-256)</dt>
            <dd>{clip.hashes.events}</dd>
            <dt>Onchain</dt>
            <dd>
              {clip.report ? (
                <a
                  className="link"
                  href={`https://solscan.io/tx/${clip.report.signature}${clip.report.cluster === 'devnet' ? '?cluster=devnet' : ''}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Memo transaction on Solana {clip.report.cluster === 'devnet' ? 'devnet' : 'mainnet'}, signed by {clip.report.wallet}
                </a>
              ) : (
                'Not written to Solana yet'
              )}
            </dd>
            <SignClip id={clip.id} canSign={clip.report !== undefined} />
            <dt>Check it yourself</dt>
            <dd>
              npm run verify -- {origin}/clip/{clip.id}
              <span className="sign-note report-note">Run this in a copy of the On Comms code. It recomputes both hashes and checks a sample of the trades against Solana.</span>
            </dd>
          </dl>
        </section>
      </div>
    </div>
  );
}
