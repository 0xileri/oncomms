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

export function ClipView({ clip, startAt = 0 }: { clip: ClipData; startAt?: number }) {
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
          acknowledgeRemotionLicense
        />
      </div>
      <div>
        <h1>{clip.token.symbol}</h1>
        <p className="sub">
          {clip.pool.name} on {clip.pool.dex} · {new Date(clip.window.from * 1000).toISOString().slice(0, 10)} {utc(clip.window.from)} to{' '}
          {utc(clip.window.to)} UTC
        </p>
        <p className="sub">
          Pool{' '}
          <a href={`https://solscan.io/account/${clip.pool.address}`} target="_blank" rel="noreferrer">
            {clip.pool.address}
          </a>
        </p>

        <h2>Take it with you</h2>
        <Downloads id={clip.id} />
        <Share clip={clip} origin={origin} />

        <h2>The commentary, line by line</h2>
        <ol className="lines">
          {clip.lines.map((l, i) => (
            <li key={l.eventId} className={`line${i === active ? ' on' : ''}`} onClick={() => seek(l.start)}>
              <div className="line-head">
                <span>{l.type.replace(/_/g, ' ').toUpperCase()}</span>
                <span>{utc(l.ts)} UTC</span>
              </div>
              <p className="line-text">{l.caption}</p>
              <div className="txs">
                {l.sigs.length === 0 ? <span className="sub">Counted across every trade in the window</span> : null}
                {l.sigs.map((s) => (
                  <a key={s} href={`https://solscan.io/tx/${s}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                    tx {short(s)}
                  </a>
                ))}
              </div>
            </li>
          ))}
        </ol>

        <h2>Match report</h2>
        <dl className="report">
          <dt>Trade record hash (SHA-256)</dt>
          <dd>{clip.hashes.record}</dd>
          <dt>Event list hash (SHA-256)</dt>
          <dd>{clip.hashes.events}</dd>
          <dt>Onchain</dt>
          <dd>
            {clip.report ? (
              <a href={`https://solscan.io/tx/${clip.report.signature}${clip.report.cluster === 'devnet' ? '?cluster=devnet' : ''}`} target="_blank" rel="noreferrer">
                Memo transaction on Solana {clip.report.cluster === 'devnet' ? 'devnet' : 'mainnet'}, signed by {clip.report.wallet}
              </a>
            ) : (
              'Not written to Solana yet'
            )}
          </dd>
          <SignClip id={clip.id} canSign={clip.report !== undefined} />
          <dt>Check it yourself</dt>
          <dd>npm run verify -- {origin}/clip/{clip.id}</dd>
        </dl>
      </div>
    </div>
  );
}
