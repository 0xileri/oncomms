import React from 'react';
import { AbsoluteFill, Audio, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { windowTimeAt, type ClipData, type ClipLine } from '../core/clip-types';

export const FPS = 30;

const C = {
  bg: '#06110d',
  panel: '#0c1d17',
  line: '#1c3a2f',
  text: '#f2f5ee',
  dim: '#8fa69a',
  accent: '#c8ff3e',
  buy: '#3ddc84',
  sell: '#ff5d62',
};
const FONT = '"Arial Black", "Helvetica Neue", Arial, sans-serif';
const BODY = '"Helvetica Neue", Arial, sans-serif';

const LABEL: Record<string, string> = {
  kickoff: 'KICK-OFF',
  crowd: 'THE CROWD',
  dominant_wallet: 'ONE WALLET',
  big_buy: 'BIG BUY',
  big_sell: 'BIG SELL',
  new_high: 'NEW HIGH',
  new_low: 'NEW LOW',
  buy_run: 'BUY RUN',
  sell_run: 'SELL RUN',
  pressure_flip: 'FLIP',
  liquidity_add: 'LIQUIDITY IN',
  liquidity_remove: 'LIQUIDITY OUT',
  comeback: 'COMEBACK',
  quiet: 'QUIET',
  full_time: 'FULL TIME',
};

function clock(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

function isShout(caption: string): boolean {
  const letters = caption.replace(/[^A-Za-z]/g, '');
  const upper = letters.replace(/[^A-Z]/g, '');
  return letters.length > 8 && upper.length / letters.length > 0.6;
}

export interface ClipProps {
  clip: ClipData;
  /** Use staticFile() for the audio path. True when rendering, false in the web player. */
  staticAudio?: boolean;
  [key: string]: unknown;
}

export const Clip: React.FC<ClipProps> = ({ clip, staticAudio }) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const t = frame / fps;
  const portrait = height > width;
  const u = Math.min(width, height) / 1080; // layout unit

  const now = windowTimeAt(clip, t);
  const { from, to } = clip.window;
  const span = Math.max(1, to - from);
  const progress = Math.min(1, Math.max(0, (now - from) / span));

  // Which line is being spoken.
  let current: ClipLine | undefined;
  for (const l of clip.lines) if (t >= l.start - 0.05) current = l;
  const shown = clip.lines.filter((l) => t >= l.start - 0.05);

  // Bars revealed so far.
  const reveal = progress * clip.bars.length;
  const lastIndex = Math.min(clip.bars.length - 1, Math.max(0, Math.ceil(reveal) - 1));
  const live = clip.bars[lastIndex];

  // Chart geometry.
  const pad = 56 * u;
  const chartW = width - pad * 2;
  const chartH = portrait ? height * 0.4 : height * 0.5;
  const lo = Math.min(...clip.bars.map((b) => b.l));
  const hi = Math.max(...clip.bars.map((b) => b.h));
  const range = hi - lo || hi || 1;
  const yMin = lo - range * 0.1;
  const yMax = hi + range * 0.12;
  const x = (ts: number): number => ((ts - from) / span) * chartW;
  const y = (p: number): number => chartH - ((p - yMin) / (yMax - yMin)) * chartH;
  const barW = Math.max(2, (chartW / clip.bars.length) * 0.62);

  const buyers = live?.buyers ?? 0;
  const sellers = live?.sellers ?? 0;
  const buyShare = buyers + sellers > 0 ? buyers / (buyers + sellers) : 0.5;

  const captionIn = current
    ? spring({ frame: frame - Math.round(current.start * fps), fps, config: { damping: 18, stiffness: 160 } })
    : 0;
  const shout = current ? isShout(current.caption) : false;
  const fadeOut = interpolate(t, [clip.durationSeconds - 0.5, clip.durationSeconds], [1, 0.0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const audioSrc = staticAudio ? staticFile(clip.audio.replace(/^\//, '')) : clip.audio;

  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, color: C.text, fontFamily: BODY }}>
      <Audio src={audioSrc} />

      {/* Pitch stripes */}
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(90deg, rgba(255,255,255,0.018) 0, rgba(255,255,255,0.018) ${120 * u}px, transparent ${120 * u}px, transparent ${240 * u}px)`,
        }}
      />

      <div style={{ position: 'absolute', inset: 0, padding: pad, display: 'flex', flexDirection: 'column', opacity: fadeOut }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 * u }}>
            <div
              style={{
                fontFamily: FONT,
                fontSize: 34 * u,
                letterSpacing: 2 * u,
                background: C.accent,
                color: C.bg,
                padding: `${6 * u}px ${16 * u}px`,
                borderRadius: 8 * u,
              }}
            >
              ON COMMS
            </div>
            <div style={{ fontSize: 22 * u, color: C.dim, letterSpacing: 3 * u }}>MATCH REPLAY</div>
          </div>
          <div style={{ fontFamily: FONT, fontSize: 30 * u, fontVariantNumeric: 'tabular-nums' }}>
            {clock(now)} <span style={{ color: C.dim, fontSize: 20 * u }}>UTC</span>
          </div>
        </div>

        {/* Fixture */}
        <div style={{ marginTop: 28 * u, display: 'flex', alignItems: 'baseline', gap: 18 * u, flexWrap: 'wrap' }}>
          <div style={{ fontFamily: FONT, fontSize: 84 * u, lineHeight: 1 }}>{clip.token.symbol}</div>
          <div style={{ fontSize: 30 * u, color: C.dim }}>
            v {clip.counterSymbol} · {clip.pool.dex}
          </div>
        </div>

        {/* Scoreboard */}
        <div style={{ marginTop: 26 * u }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: FONT, fontSize: 30 * u }}>
            <div style={{ color: C.buy }}>
              {buyers.toLocaleString('en-US')} <span style={{ fontSize: 20 * u, color: C.dim }}>BUYERS</span>
            </div>
            <div style={{ color: C.sell }}>
              <span style={{ fontSize: 20 * u, color: C.dim }}>SELLERS</span> {sellers.toLocaleString('en-US')}
            </div>
          </div>
          <div style={{ marginTop: 10 * u, height: 14 * u, borderRadius: 7 * u, background: C.sell, overflow: 'hidden' }}>
            <div style={{ width: `${buyShare * 100}%`, height: '100%', background: C.buy }} />
          </div>
        </div>

        {/* Chart */}
        <div
          style={{
            marginTop: 28 * u,
            background: C.panel,
            border: `${2 * u}px solid ${C.line}`,
            borderRadius: 20 * u,
            padding: 0,
            overflow: 'hidden',
          }}
        >
          <svg width={chartW} height={chartH} viewBox={`0 0 ${chartW} ${chartH}`} style={{ display: 'block' }}>
            {[0.25, 0.5, 0.75].map((g) => (
              <line key={g} x1={0} x2={chartW} y1={chartH * g} y2={chartH * g} stroke={C.line} strokeWidth={1.5 * u} />
            ))}
            {clip.bars.map((b, i) => {
              if (i > lastIndex) return null;
              const cx = x(b.t + clip.barSeconds / 2);
              const up = b.c >= b.o;
              const top = y(Math.max(b.o, b.c));
              const bottom = y(Math.min(b.o, b.c));
              const grow = i === lastIndex ? Math.min(1, reveal - i + 0.15) : 1;
              return (
                <g key={b.t} opacity={0.35 + 0.65 * grow}>
                  <line x1={cx} x2={cx} y1={y(b.h)} y2={y(b.l)} stroke={up ? C.buy : C.sell} strokeWidth={Math.max(1.5, 2 * u)} />
                  <rect x={cx - barW / 2} y={top} width={barW} height={Math.max(2 * u, bottom - top)} fill={up ? C.buy : C.sell} rx={1.5 * u} />
                </g>
              );
            })}
            {/* Playhead */}
            <line x1={x(now)} x2={x(now)} y1={0} y2={chartH} stroke={C.accent} strokeWidth={2 * u} strokeDasharray={`${8 * u} ${8 * u}`} opacity={0.7} />
            {/* Event markers */}
            {shown.map((l, i) => {
              const mx = Math.min(chartW - 12 * u, Math.max(12 * u, x(l.ts)));
              const my = Math.min(chartH - 14 * u, Math.max(14 * u, y(l.priceUsd)));
              const pop = spring({ frame: frame - Math.round(l.start * fps), fps, config: { damping: 12, stiffness: 180 } });
              const isCurrent = l === current;
              const labelAbove = my > chartH * 0.3;
              const anchor = mx > chartW * 0.75 ? 'end' : mx < chartW * 0.25 ? 'start' : 'middle';
              return (
                <g key={l.eventId} opacity={isCurrent ? 1 : 0.55}>
                  <circle cx={mx} cy={my} r={(isCurrent ? 15 : 9) * u * pop} fill={isCurrent ? C.accent : C.text} stroke={C.bg} strokeWidth={3 * u} />
                  {isCurrent ? (
                    <text
                      x={mx}
                      y={labelAbove ? my - 26 * u : my + 44 * u}
                      textAnchor={anchor}
                      fontFamily={FONT}
                      fontSize={24 * u}
                      fill={C.accent}
                      opacity={pop}
                    >
                      {LABEL[l.type] ?? ''}
                    </text>
                  ) : null}
                  <text x={mx} y={my + 4 * u} textAnchor="middle" fontFamily={FONT} fontSize={0} fill={C.bg}>
                    {i + 1}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Caption */}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: `${20 * u}px ${10 * u}px` }}>
          {current ? (
            <div
              style={{
                fontFamily: FONT,
                fontSize: (shout ? 62 : 52) * u * (portrait ? 1 : 0.8),
                lineHeight: 1.18,
                textAlign: 'center',
                color: shout ? C.accent : C.text,
                opacity: captionIn,
                transform: `translateY(${(1 - captionIn) * 30 * u}px) scale(${shout ? 0.96 + 0.04 * captionIn : 1})`,
                textWrap: 'balance' as never,
              }}
            >
              {current.caption}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 22 * u, color: C.dim }}>
          <div>Every line is a real onchain event</div>
          <div style={{ color: C.text }}>Data by CoinGecko API</div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
