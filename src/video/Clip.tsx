import React from 'react';
import { AbsoluteFill, Audio, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { windowTimeAt, type ClipData, type ClipLine } from '../core/clip-types';
import { BODY_FONT as BODY, DISPLAY_FONT as FONT } from './fonts';

export const FPS = 30;

// Same palette as the site (src/app/globals.css): beige paper, ink, lemon as a fill behind ink.
const C = {
  bg: '#f3ead8',
  panel: '#fbf6ea',
  line: '#dccfb4',
  text: '#1d1a12',
  dim: '#6b5f45',
  accent: '#f6de2a',
  buy: '#17693b',
  sell: '#b3261e',
};

const TAU = Math.PI * 2;

/** Soft colour fields that drift behind everything. Each one moves on its own slow loop. */
const FIELDS = [
  { color: 'rgba(246, 222, 42, 0.5)', size: 1.5, x: 0.18, y: 0.16, dx: 0.1, dy: 0.05, hz: 0.07, phase: 0 },
  { color: 'rgba(255, 255, 255, 0.65)', size: 1.2, x: 0.88, y: 0.5, dx: 0.07, dy: 0.09, hz: 0.05, phase: 2.1 },
  { color: 'rgba(236, 160, 84, 0.26)', size: 1.4, x: 0.3, y: 0.92, dx: 0.11, dy: 0.04, hz: 0.04, phase: 4 },
];

/** The moving backdrop: drifting colour, sliding pitch stripes, and a centre circle that sends out slow ripples. */
const Ambient: React.FC<{ t: number; width: number; height: number; u: number }> = ({ t, width, height, u }) => {
  const m = Math.min(width, height);
  const cx = width / 2;
  const cy = height > width ? height * 0.74 : height * 0.5;
  const ring = m * 0.34;
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      {FIELDS.map((f, i) => {
        const size = f.size * m;
        const fx = (f.x + f.dx * Math.sin(TAU * f.hz * t + f.phase)) * width;
        const fy = (f.y + f.dy * Math.cos(TAU * f.hz * 0.8 * t + f.phase)) * height;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: fx - size / 2,
              top: fy - size / 2,
              width: size,
              height: size,
              backgroundImage: `radial-gradient(circle, ${f.color} 0%, transparent 68%)`,
            }}
          />
        );
      })}
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(90deg, rgba(60,45,10,0.035) 0, rgba(60,45,10,0.035) ${120 * u}px, transparent ${120 * u}px, transparent ${240 * u}px)`,
          backgroundPositionX: (t * 5 * u) % (240 * u),
        }}
      />
      <svg width={width} height={height} style={{ position: 'absolute', inset: 0 }}>
        <circle cx={cx} cy={cy} r={ring * (1 + 0.025 * Math.sin(TAU * 0.1 * t))} fill="none" stroke={C.text} strokeOpacity={0.08} strokeWidth={3 * u} />
        {[0, 1, 2].map((k) => {
          const life = (t / 9 + k / 3) % 1;
          return (
            <circle key={k} cx={cx} cy={cy} r={ring * (1 + life * 1.6)} fill="none" stroke={C.text} strokeOpacity={0.07 * (1 - life)} strokeWidth={2 * u} />
          );
        })}
      </svg>
    </AbsoluteFill>
  );
};

/** The brand mark, with its sound bars breathing. */
const Mark: React.FC<{ t: number; size: number }> = ({ t, size }) => {
  const bars = [5, 12, 19, 10, 4];
  return (
    <svg width={size} height={size} viewBox="0 0 36 36">
      <circle cx={18} cy={18} r={16} fill={C.accent} stroke={C.text} strokeWidth={2.5} />
      {bars.map((h, i) => {
        const len = h * (0.72 + 0.28 * Math.sin(TAU * 0.45 * t + i * 1.3));
        const bx = 9.5 + i * 4.25;
        return <line key={i} x1={bx} x2={bx} y1={18 - len / 2} y2={18 + len / 2} stroke={C.text} strokeWidth={2.6} strokeLinecap="round" />;
      })}
    </svg>
  );
};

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
  lp_burn: 'LP BURNED',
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
  [key: string]: unknown;
}

export const Clip: React.FC<ClipProps> = ({ clip }) => {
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

  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, color: C.text, fontFamily: BODY }}>
      {clip.audio ? <Audio src={clip.audio} /> : null}

      <Ambient t={t} width={width} height={height} u={u} />

      <div style={{ position: 'absolute', inset: 0, padding: pad, display: 'flex', flexDirection: 'column', opacity: fadeOut }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 * u }}>
            <Mark t={t} size={52 * u} />
            <div style={{ fontFamily: FONT, fontSize: 34 * u, letterSpacing: 2 * u, marginLeft: -4 * u }}>ON COMMS</div>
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
            <line x1={x(now)} x2={x(now)} y1={0} y2={chartH} stroke={C.text} strokeWidth={2 * u} strokeDasharray={`${8 * u} ${8 * u}`} opacity={0.5} />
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
                  <circle cx={mx} cy={my} r={(isCurrent ? 15 : 9) * u * pop} fill={isCurrent ? C.accent : C.text} stroke={isCurrent ? C.text : C.panel} strokeWidth={3 * u} />
                  {isCurrent ? (
                    <text
                      x={mx}
                      y={labelAbove ? my - 26 * u : my + 44 * u}
                      textAnchor={anchor}
                      fontFamily={FONT}
                      fontSize={24 * u}
                      fill={C.text}
                      stroke={C.panel}
                      strokeWidth={8 * u}
                      strokeLinejoin="round"
                      paintOrder="stroke"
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
                color: C.text,
                opacity: captionIn,
                transform: `translateY(${(1 - captionIn) * 30 * u}px) scale(${shout ? 0.96 + 0.04 * captionIn : 1})`,
                textWrap: 'balance' as never,
              }}
            >
              {shout ? (
                // A shouted line sits on lemon, the way the site highlights the line being played.
                <span
                  style={{
                    background: C.accent,
                    padding: `${2 * u}px ${12 * u}px`,
                    boxDecorationBreak: 'clone',
                    WebkitBoxDecorationBreak: 'clone',
                  }}
                >
                  {current.caption}
                </span>
              ) : (
                current.caption
              )}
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
