import React from 'react';
import { AbsoluteFill, Audio, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { windowTimeAt, type ClipData, type ClipLine } from '../core/clip-types';
import { BODY_FONT as BODY, DISPLAY_FONT as FONT } from './fonts';
import { CAPTION_LINE_HEIGHT, SITE, dataCredit, fitCaption, fitLine, layout, placeLabel, textWidth } from './layout';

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

/** The backdrop is redrawn on every third frame only, so most frames repeat the one before and compress to almost nothing. */
const AMBIENT_STEP = 3;

/** Two wide, soft colour fields that drift slowly behind everything. */
const FIELDS = [
  { color: 'rgba(246, 222, 42, 0.42)', size: 2, x: 0.2, y: 0.18, dx: 0.05, dy: 0.03, hz: 0.03, phase: 0 },
  { color: 'rgba(255, 255, 255, 0.6)', size: 1.8, x: 0.85, y: 0.62, dx: 0.04, dy: 0.05, hz: 0.024, phase: 2.1 },
];

/** The moving backdrop: drifting colour over still pitch stripes, and a centre circle that sends out one slow ripple. */
const Ambient: React.FC<{ t: number; width: number; height: number; u: number }> = ({ t, width, height, u }) => {
  const m = Math.min(width, height);
  const cx = width / 2;
  const cy = height > width ? height * 0.74 : height * 0.5;
  const ring = m * 0.34;
  const life = (t / 12) % 1;
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      {FIELDS.map((f, i) => {
        const size = f.size * m;
        // Whole pixels, and moved with a transform so the browser paints each field once.
        const dx = Math.round(f.dx * Math.sin(TAU * f.hz * t + f.phase) * width);
        const dy = Math.round(f.dy * Math.cos(TAU * f.hz * 0.8 * t + f.phase) * height);
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: f.x * width - size / 2,
              top: f.y * height - size / 2,
              width: size,
              height: size,
              backgroundImage: `radial-gradient(circle, ${f.color} 0%, transparent 68%)`,
              transform: `translate3d(${dx}px, ${dy}px, 0)`,
              willChange: 'transform',
            }}
          />
        );
      })}
      <AbsoluteFill
        style={{
          backgroundImage: `repeating-linear-gradient(90deg, rgba(60,45,10,0.035) 0, rgba(60,45,10,0.035) ${120 * u}px, transparent ${120 * u}px, transparent ${240 * u}px)`,
        }}
      />
      <svg width={width} height={height} style={{ position: 'absolute', inset: 0 }}>
        <circle cx={cx} cy={cy} r={ring} fill="none" stroke={C.text} strokeOpacity={0.08} strokeWidth={3 * u} />
        <circle cx={cx} cy={cy} r={ring * (1 + life * 1.4)} fill="none" stroke={C.text} strokeOpacity={0.07 * (1 - life)} strokeWidth={2 * u} />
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
  /** Host name printed with the clip id. Defaults to the On Comms site. */
  site?: string;
  [key: string]: unknown;
}

export const Clip: React.FC<ClipProps> = ({ clip, site }) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const t = frame / fps;
  const L = layout(width, height);
  const { u, portrait, pad, innerW } = L;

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

  // Chart geometry. The plot is the inside of the chart box, so nothing drawn in it meets the border.
  const plotW = innerW - L.chartBorder * 2;
  const plotH = L.chart - L.chartBorder * 2;
  const lo = Math.min(...clip.bars.map((b) => b.l));
  const hi = Math.max(...clip.bars.map((b) => b.h));
  const range = hi - lo || hi || 1;
  const yMin = lo - range * 0.1;
  const yMax = hi + range * 0.12;
  const x = (ts: number): number => ((ts - from) / span) * plotW;
  const y = (p: number): number => plotH - ((p - yMin) / (yMax - yMin)) * plotH;
  const barW = Math.max(2, (plotW / clip.bars.length) * 0.62);
  // Up candles are drawn hollow and down candles solid, so they differ by more than colour.
  const outline = Math.min(2.5 * u, barW / 3);

  const buyers = live?.buyers ?? 0;
  const sellers = live?.sellers ?? 0;
  const buyShare = buyers + sellers > 0 ? buyers / (buyers + sellers) : 0.5;

  // A line that starts with the clip is fully in from the first frame, so the video never opens empty.
  const enter = (l: ClipLine, damping: number, stiffness: number): number => {
    const since = frame - Math.round(l.start * fps);
    return Math.round(l.start * fps) <= 0 ? 1 : spring({ frame: since, fps, config: { damping, stiffness } });
  };
  const captionIn = current ? enter(current, 18, 160) : 1;
  const shout = current ? isShout(current.caption) : false;
  // Before the first line there is no caption yet: say which match this is.
  const captionText = current
    ? current.caption
    : `${new Date(from * 1000).toISOString().slice(0, 10)}, ${clock(from).slice(0, 5)} to ${clock(to).slice(0, 5)} UTC`;
  const captionPad = 10 * u;
  const captionW = innerW - captionPad * 2 - (shout ? 24 * u : 0);
  const captionSize = fitCaption(captionText, captionW, L.caption, (shout ? 62 : 52) * u * (portrait ? 1 : 0.8));

  // Top rows.
  const fixtureW = portrait ? innerW : innerW * 0.46;
  const symbolSize = fitLine(clip.token.symbol, fixtureW * 0.72, 84 * u);
  const fixture = (
    <div style={{ width: fixtureW, height: L.fixture, display: 'flex', alignItems: 'baseline', gap: 18 * u, overflow: 'hidden', flexShrink: 0 }}>
      <div style={{ fontFamily: FONT, fontSize: symbolSize, lineHeight: `${L.fixture}px`, whiteSpace: 'nowrap', flexShrink: 0 }}>{clip.token.symbol}</div>
      <div style={{ fontSize: 30 * u, color: C.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
        v {clip.counterSymbol} · {clip.pool.dex}
      </div>
    </div>
  );
  const scoreboard = (
    <div style={{ height: L.scoreboard, flex: portrait ? undefined : 1, flexShrink: portrait ? 0 : undefined, minWidth: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontFamily: FONT, fontSize: 32 * u, lineHeight: `${42 * u}px`, whiteSpace: 'nowrap' }}>
        <div style={{ color: C.buy }}>
          {buyers.toLocaleString('en-US')} <span style={{ fontSize: L.small, color: C.dim }}>BUYERS</span>
        </div>
        <div style={{ color: C.sell }}>
          <span style={{ fontSize: L.small, color: C.dim }}>SELLERS</span> {sellers.toLocaleString('en-US')}
        </div>
      </div>
      {/* Buyers fill from the left in solid green; sellers are striped, with a gap where the two meet. */}
      <div style={{ marginTop: 10 * u, height: 20 * u, borderRadius: 10 * u, display: 'flex', gap: 5 * u, overflow: 'hidden' }}>
        <div style={{ width: `${buyShare * 100}%`, height: '100%', background: C.buy, flexShrink: 0 }} />
        <div
          style={{
            flex: 1,
            height: '100%',
            backgroundImage: `repeating-linear-gradient(135deg, ${C.sell} 0, ${C.sell} ${7 * u}px, ${C.panel} ${7 * u}px, ${C.panel} ${11 * u}px)`,
          }}
        />
      </div>
    </div>
  );

  // Notes under the chart: what the clip is, where to check it, and where the data came from.
  const claim = 'Every line is a real onchain event';
  const credit = dataCredit(clip.source);
  const address = `${site ?? SITE}/clip/${clip.id}`;
  const noteGap = 30 * u;
  const note: React.CSSProperties = { height: L.noteRow, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: noteGap, whiteSpace: 'nowrap', color: C.dim };
  const creditStyle: React.CSSProperties = { color: C.text, fontWeight: 600, flexShrink: 0 };
  const notes = portrait ? (
    <>
      <div style={{ ...note, fontSize: fitLine(`${claim}${credit}`, innerW - noteGap, L.small, false) }}>
        <div>{claim}</div>
        <div style={creditStyle}>{credit}</div>
      </div>
      <div style={{ ...note, fontSize: fitLine(address, innerW, L.small, false) }}>
        <div style={{ color: C.text }}>{address}</div>
      </div>
    </>
  ) : (
    <div style={{ ...note, fontSize: fitLine(`${claim} · ${address}${credit}`, innerW - noteGap, L.small, false) }}>
      <div>
        {claim} · <span style={{ color: C.text }}>{address}</span>
      </div>
      <div style={creditStyle}>{credit}</div>
    </div>
  );

  // Event markers and the label of the one being called.
  const markerEdge = 20 * u;
  const labelSize = 30 * u;
  const candlesBetween = (x0: number, x1: number) =>
    clip.bars.filter((b) => {
      const cx = x(b.t + clip.barSeconds / 2);
      return cx >= x0 - barW && cx <= x1 + barW;
    });

  return (
    <AbsoluteFill style={{ backgroundColor: C.bg, color: C.text, fontFamily: BODY }}>
      {clip.audio ? <Audio src={clip.audio} /> : null}

      <Ambient t={(Math.floor(frame / AMBIENT_STEP) * AMBIENT_STEP) / fps} width={width} height={height} u={u} />

      <div style={{ position: 'absolute', inset: 0, padding: `${pad}px ${pad}px ${L.bottom}px`, display: 'flex', flexDirection: 'column' }}>
        {/* Header */}
        <div style={{ height: L.header, flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', whiteSpace: 'nowrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 * u }}>
            <Mark t={t} size={52 * u} />
            <div style={{ fontFamily: FONT, fontSize: 34 * u, letterSpacing: 2 * u, marginLeft: -4 * u }}>ON COMMS</div>
            <div style={{ fontSize: L.small, color: C.dim, letterSpacing: 2 * u }}>MATCH REPLAY</div>
          </div>
          <div style={{ fontFamily: FONT, fontSize: 32 * u, fontVariantNumeric: 'tabular-nums' }}>
            {clock(now)} <span style={{ color: C.dim, fontSize: L.small }}>UTC</span>
          </div>
        </div>

        {/* Fixture and scoreboard */}
        {portrait ? (
          <>
            <div style={{ marginTop: L.gap }}>{fixture}</div>
            <div style={{ marginTop: L.gap }}>{scoreboard}</div>
          </>
        ) : (
          <div style={{ marginTop: L.gap, height: L.fixture, flexShrink: 0, display: 'flex', alignItems: 'flex-end', gap: 60 * u }}>
            {fixture}
            {scoreboard}
          </div>
        )}

        {/* Chart */}
        <div
          style={{
            marginTop: L.gap,
            height: L.chart,
            flexShrink: 0,
            boxSizing: 'border-box',
            background: C.panel,
            border: `${L.chartBorder}px solid ${C.line}`,
            borderRadius: 20 * u,
            overflow: 'hidden',
          }}
        >
          <svg width={plotW} height={plotH} viewBox={`0 0 ${plotW} ${plotH}`} style={{ display: 'block' }}>
            {[0.25, 0.5, 0.75].map((g) => (
              <line key={g} x1={0} x2={plotW} y1={plotH * g} y2={plotH * g} stroke={C.line} strokeWidth={1.5 * u} />
            ))}
            {clip.bars.map((b, i) => {
              if (i > lastIndex) return null;
              const cx = x(b.t + clip.barSeconds / 2);
              const up = b.c >= b.o;
              const top = y(Math.max(b.o, b.c));
              const bodyH = Math.max(2 * u, y(Math.min(b.o, b.c)) - top);
              // The newest bar fades in. The first bar is always fully drawn, so the chart is never empty.
              const grow = i === lastIndex && i > 0 ? Math.min(1, reveal - i + 0.15) : 1;
              const color = up ? C.buy : C.sell;
              return (
                <g key={b.t} opacity={0.35 + 0.65 * grow}>
                  <line x1={cx} x2={cx} y1={y(b.h)} y2={y(b.l)} stroke={color} strokeWidth={Math.max(1.5, 2 * u)} />
                  {up ? (
                    <rect
                      x={cx - barW / 2 + outline / 2}
                      y={top + Math.min(outline, bodyH) / 2}
                      width={barW - outline}
                      height={Math.max(0, bodyH - Math.min(outline, bodyH))}
                      fill={C.panel}
                      stroke={color}
                      strokeWidth={Math.min(outline, bodyH)}
                    />
                  ) : (
                    <rect x={cx - barW / 2} y={top} width={barW} height={bodyH} fill={color} rx={1.5 * u} />
                  )}
                </g>
              );
            })}
            {/* Playhead */}
            <line x1={x(now)} x2={x(now)} y1={0} y2={plotH} stroke={C.text} strokeWidth={2 * u} strokeDasharray={`${8 * u} ${8 * u}`} opacity={0.5} />
            {/* Event markers, kept whole inside the plot */}
            {shown.map((l) => {
              const mx = Math.min(plotW - markerEdge, Math.max(markerEdge, x(l.ts)));
              const my = Math.min(plotH - markerEdge, Math.max(markerEdge, y(l.priceUsd)));
              const pop = enter(l, 12, 180);
              const isCurrent = l === current;
              const r = (isCurrent ? 15 : 9) * u;
              const text = LABEL[l.type] ?? '';
              const at =
                isCurrent && text
                  ? placeLabel({
                      x: mx,
                      labelW: textWidth(text) * labelSize,
                      size: labelSize,
                      plotW,
                      plotH,
                      margin: 10 * u,
                      top: (x0, x1) => Math.min(my - r, ...candlesBetween(x0, x1).map((b) => y(b.h))),
                      bottom: (x0, x1) => Math.max(my + r, ...candlesBetween(x0, x1).map((b) => y(b.l))),
                    })
                  : null;
              return (
                <g key={l.eventId} opacity={isCurrent ? 1 : 0.55}>
                  <circle cx={mx} cy={my} r={r * pop} fill={isCurrent ? C.accent : C.text} stroke={isCurrent ? C.text : C.panel} strokeWidth={3 * u} />
                  {at ? (
                    <text
                      x={at.x}
                      y={at.y}
                      textAnchor="start"
                      fontFamily={FONT}
                      fontSize={labelSize}
                      fill={C.text}
                      stroke={C.panel}
                      strokeWidth={6 * u}
                      strokeLinejoin="round"
                      paintOrder="stroke"
                      opacity={pop}
                    >
                      {text}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Notes */}
        <div style={{ marginTop: 12 * u, flexShrink: 0 }}>{notes}</div>

        {/* Caption. Its box has a fixed height and a long caption is set smaller, so it never pushes the chart or leaves the frame. */}
        <div style={{ height: L.caption, flexShrink: 0, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: `0 ${captionPad}px`, boxSizing: 'border-box' }}>
          <div
            style={{
              fontFamily: current ? FONT : BODY,
              fontSize: current ? captionSize : Math.min(captionSize, 40 * u),
              lineHeight: CAPTION_LINE_HEIGHT,
              textAlign: 'center',
              color: current ? C.text : C.dim,
              opacity: captionIn,
              transform: `translateY(${(1 - captionIn) * 30 * u}px) scale(${shout ? 0.96 + 0.04 * captionIn : 1})`,
              textWrap: 'balance' as never,
              overflowWrap: 'anywhere',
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
                {captionText}
              </span>
            ) : (
              captionText
            )}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
