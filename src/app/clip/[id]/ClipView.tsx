'use client';

import { Player, Thumbnail, type PlayerRef } from '@remotion/player';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react';
import type { ClipData } from '../../../core/clip-types';
import { Clip, FPS } from '../../../video/Clip';
import type { ClipFacts } from '../../clip-facts';
import { COINGECKO_API_URL, SITE_URL, clock, lineAt, loudestLine, plural, shownName, toggleSound } from '../../site';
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

const ICON = { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'currentColor', 'aria-hidden': true, focusable: false } as const;

/**
 * The player's controls, on a solid bar under the video. The video is drawn on beige,
 * so controls laid over it would be hard to read and would cover its footer line.
 */
function PlayerBar({
  player,
  stage,
  frames,
  startFrame,
  name,
  onSeek,
}: {
  player: RefObject<PlayerRef | null>;
  stage: RefObject<HTMLDivElement | null>;
  frames: number;
  startFrame: number;
  name: string;
  /** Called when the visitor moves the seek line. */
  onSeek: () => void;
}) {
  const [frame, setFrame] = useState(startFrame);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const onTime = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onMute = (e: { detail: { isMuted: boolean } }) => setMuted(e.detail.isMuted);
    p.addEventListener('timeupdate', onTime);
    p.addEventListener('seeked', onTime);
    p.addEventListener('play', onPlay);
    p.addEventListener('pause', onPause);
    p.addEventListener('ended', onPause);
    p.addEventListener('mutechange', onMute);
    // The player announces its first state before this listener exists.
    setMuted(p.isMuted());
    return () => {
      p.removeEventListener('timeupdate', onTime);
      p.removeEventListener('seeked', onTime);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('pause', onPause);
      p.removeEventListener('ended', onPause);
      p.removeEventListener('mutechange', onMute);
    };
  }, [player]);

  useEffect(() => {
    setCanFullscreen(document.fullscreenEnabled === true);
    const onChange = () => setFullscreen(document.fullscreenElement !== null && document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [stage]);

  const toggleMute = () => {
    const p = player.current;
    if (p) toggleSound(p);
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void stage.current?.requestFullscreen().catch(() => {});
  };

  const total = clock((frames - 1) / FPS);
  return (
    <div className="player-bar" role="group" aria-label={`Player controls for ${name}`}>
      <input
        className="player-seek"
        type="range"
        min={0}
        max={frames - 1}
        step={FPS}
        value={Math.min(frame, frames - 1)}
        onChange={(e) => {
          const to = Number(e.target.value);
          setFrame(to);
          player.current?.seekTo(to);
          onSeek();
        }}
        aria-label="Position in the clip"
        aria-valuetext={`${clock(frame / FPS)} of ${total}`}
      />
      <button type="button" className="player-btn" onClick={(e) => player.current?.toggle(e)} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? (
          <svg {...ICON}>
            <path d="M6 4h4v16H6zM14 4h4v16h-4z" />
          </svg>
        ) : (
          <svg {...ICON}>
            <path d="M7 4l13 8-13 8z" />
          </svg>
        )}
      </button>
      <span className="player-time">
        {clock(frame / FPS)} / {total}
      </span>
      <button type="button" className="player-btn" onClick={toggleMute} aria-label={muted ? 'Turn sound on' : 'Turn sound off'} aria-pressed={muted}>
        {muted ? (
          <svg {...ICON}>
            <path d="M4 9v6h4l5 4V5L8 9z" />
            <path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        ) : (
          <svg {...ICON}>
            <path d="M4 9v6h4l5 4V5L8 9z" />
            <path d="M16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        )}
      </button>
      {canFullscreen ? (
        <button type="button" className="player-btn" onClick={toggleFullscreen} aria-label={fullscreen ? 'Leave full screen' : 'Full screen'}>
          <svg {...ICON}>
            <path d="M5 9V5h4M15 5h4v4M19 15v4h-4M9 19H5v-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

const API_NAME: Record<ClipFacts['api'], string> = {
  'coingecko-pro': 'CoinGecko API, onchain endpoints',
  'coingecko-demo': 'CoinGecko API, onchain endpoints (demo plan)',
  'geckoterminal-public': 'GeckoTerminal public API (CoinGecko’s onchain data, no key)',
};

function candleTimeframe(seconds: number): string {
  return seconds < 60 ? 'second' : seconds < 3600 ? 'minute' : 'hour';
}

function when(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

/** What was fetched for this clip, and from which CoinGecko endpoint. */
function DataSource({ clip, facts }: { clip: ClipData; facts: ClipFacts | null }) {
  const source = (
    <a className="link" href={COINGECKO_API_URL} target="_blank" rel="noreferrer">
      {API_NAME[(facts?.api ?? clip.source) as ClipFacts['api']] ?? 'CoinGecko API, onchain endpoints'}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
  if (!facts) {
    return (
      <dl className="report">
        <dt>Source</dt>
        <dd>{source}</dd>
        <dt>Price candles</dt>
        <dd>
          {plural(clip.bars.length, 'bar', 'bars')} of {clip.barSeconds} seconds on the chart
        </dd>
      </dl>
    );
  }
  const full = facts.api === 'coingecko-pro';
  return (
    <dl className="report">
      <dt>Source</dt>
      <dd>
        {source}, fetched {when(facts.fetchedAt)}
      </dd>
      <dt>Trades</dt>
      <dd>
        {plural(facts.trades, 'trade', 'trades')} in the window{full ? ': every one, none sampled' : ''}
        {facts.leadInTrades > 0 ? `, plus ${plural(facts.leadInTrades, 'earlier one', 'earlier ones')} used only as a baseline` : ''}
        {facts.anomalous > 0
          ? `. ${plural(facts.anomalous, 'trade that CoinGecko flags as anomalous is', 'trades that CoinGecko flags as anomalous are')} kept, not dropped`
          : ''}
        {facts.windowShortened ? '. The window was shortened so that every trade in it could be fetched' : ''}
        <span className="report-path">networks/solana/pools/{'{pool}'}/{full ? 'trades/range' : 'trades'}</span>
      </dd>
      <dt>Price candles</dt>
      <dd>
        {plural(facts.candles, 'candle', 'candles')} of {facts.candleSeconds} seconds
        <span className="report-path">
          networks/solana/pools/{'{pool}'}/ohlcv/{candleTimeframe(facts.candleSeconds)}
        </span>
      </dd>
      <dt>Pool</dt>
      <dd>
        {shownName(clip.pool.name, 40)} on {shownName(clip.pool.dex)}: its two tokens, its DEX and when it was created
        <span className="report-path">networks/solana/pools/{'{pool}'}</span>
      </dd>
      <dt>Liquidity</dt>
      <dd>
        {facts.liquidityCoverage === 'coingecko' ? (
          <>
            {facts.liquidityFromApi > 0 ? plural(facts.liquidityFromApi, 'add or removal', 'adds and removals') : 'No adds or removals'} in the window
            {facts.liquidityFromChain > 0 ? `, and ${plural(facts.liquidityFromChain, 'LP burn', 'LP burns')} read from Solana itself` : ''}
            <span className="report-path">networks/solana/pools/{'{pool}'}/liquidity_events</span>
          </>
        ) : facts.liquidityCoverage === 'rpc' ? (
          `${plural(facts.liquidityFromChain, 'liquidity move', 'liquidity moves')} read from Solana itself. CoinGecko’s liquidity_events endpoint was not available for this pool and window.`
        ) : (
          'No liquidity events were available for this pool and window.'
        )}
      </dd>
    </dl>
  );
}

/** How long the page keeps asking for a match report that is not onchain yet: often at first, then slowly. */
const REPORT_WATCH = { fastMs: 3000, fastFor: 120_000, slowMs: 15_000, stopAfter: 360_000 };

/**
 * What to say about a match report that is not onchain yet: the server tries
 * again a few times, then gives up. A new clip is shown a moment before its
 * report lands, so the page keeps asking and loads the report when it is there.
 */
function ReportPending({ id }: { id: string }) {
  const router = useRouter();
  const [state, setState] = useState<string | null>(null);
  const [watching, setWatching] = useState(true);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const began = Date.now();
    const tick = async () => {
      let next: string | null = null;
      try {
        const res = await fetch(`/api/clips/${id}/status`, { cache: 'no-store' });
        if (!live) return;
        // No status for this clip: nothing will change.
        if (res.status === 404) return setWatching(false);
        if (res.ok) next = ((await res.json()) as { matchReport?: { state?: string } }).matchReport?.state ?? null;
        if (!live) return;
        if (res.ok) setState(next);
      } catch {
        if (!live) return;
      }
      // Written: load the page again from the server, which now has the report.
      if (next === 'written') router.refresh();
      const spent = Date.now() - began;
      if (next === 'failed' || spent >= REPORT_WATCH.stopAfter) return setWatching(false);
      timer = setTimeout(tick, spent < REPORT_WATCH.fastFor ? REPORT_WATCH.fastMs : REPORT_WATCH.slowMs);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [id, router]);
  if (state === 'failed') return <>Not written to Solana: the site tried several times and gave up.</>;
  if (watching) return <>Not written to Solana yet. This page shows the report as soon as it is there.</>;
  if (state === 'retrying') return <>Not written to Solana yet. The site is trying again; reload in a few minutes.</>;
  return <>Not written to Solana yet</>;
}

/** A clip: the player, its commentary line by line, where its data came from and its match report. `embedded` is for the home page, where it sits under a heading. */
export function ClipView({
  clip,
  facts = null,
  startAt = 0,
  embedded = false,
  site,
  origin: served = SITE_URL,
  repo = null,
}: {
  clip: ClipData;
  /** The site's address, for the first render. Given by the server page for the same reason as `site`. */
  origin?: string;
  /** The link to the source code, or null while the repository is private. Given by the server page. */
  repo?: string | null;
  /** Host name printed in the video. Given by the server page, because the browser cannot read the server's SITE_URL. */
  site?: string;
  facts?: ClipFacts | null;
  startAt?: number;
  embedded?: boolean;
}) {
  const Title = embedded ? 'h3' : 'h1';
  const Part = embedded ? 'h4' : 'h2';
  const player = useRef<PlayerRef>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frames = Math.ceil(clip.durationSeconds * FPS);
  const startFrame = Math.min(frames - 1, Math.max(0, Math.round(startAt * FPS)));
  // No line is the current one until something has played.
  const [started, setStarted] = useState(startAt > 0);
  const [active, setActive] = useState(() => lineAt(clip.lines, startAt));
  // The poster covers the video until the first play. Moving the seek line takes it away, so the frame picked can be seen.
  const [poster, setPoster] = useState(startAt <= 0);
  const hidePoster = useCallback(() => setPoster(false), []);
  // The server's address first, so both renders agree; then the address the visitor is really on.
  const [origin, setOrigin] = useState(served);
  useEffect(() => setOrigin(window.location.origin), []);

  useEffect(() => {
    const p = player.current;
    if (!p) return;
    // Runs on every frame, but only a change of line re-renders the page.
    const onFrame = (e: { detail: { frame: number } }) => setActive(lineAt(clip.lines, e.detail.frame / FPS));
    const onPlay = () => setStarted(true);
    const onEnded = () => setStarted(false);
    p.addEventListener('frameupdate', onFrame);
    p.addEventListener('play', onPlay);
    p.addEventListener('ended', onEnded);
    return () => {
      p.removeEventListener('frameupdate', onFrame);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('ended', onEnded);
    };
  }, [clip.lines]);

  // The same object on every render, so the video is not drawn again when the page around it changes.
  const inputProps = useMemo(() => ({ clip, site }), [clip, site]);
  const posterProps = useMemo(() => ({ clip: { ...clip, audio: '' }, site }), [clip, site]);

  // Before the first play, show the clip's biggest moment instead of an empty chart.
  const posterFrame = Math.min(frames - 1, Math.round(((loudestLine(clip.lines)?.start ?? 0) + 1.2) * FPS));
  const renderPoster = useCallback(
    () => (
      <Thumbnail
        component={Clip}
        inputProps={posterProps}
        frameToDisplay={posterFrame}
        durationInFrames={frames}
        fps={FPS}
        compositionWidth={1080}
        compositionHeight={1920}
        style={{ width: '100%', height: '100%' }}
      />
    ),
    [posterProps, posterFrame, frames],
  );

  // Keyboard focus stays on the line that was picked.
  const seek = (seconds: number, e: MouseEvent) => {
    const p = player.current;
    if (!p) return;
    p.seekTo(Math.round(seconds * FPS));
    p.play(e);
  };

  const current = started ? active : -1;
  const symbol = shownName(clip.token.symbol);

  return (
    <div className="clip">
      <div className="clip-stage">
        <div className="player" ref={stage}>
          <div className="player-video">
            <Player
              ref={player}
              component={Clip}
              inputProps={inputProps}
              durationInFrames={frames}
              fps={FPS}
              initialFrame={startFrame}
              compositionWidth={1080}
              compositionHeight={1920}
              // Fills the box around it, which keeps 9:16 on the page and takes the whole screen in full screen.
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
              // The controls are the bar below. The player's own would also move keyboard
              // focus to its play button on load and on every play and pause.
              controls={false}
              // Full volume, whatever an earlier visit stored: the bar below has a sound button and no volume slider.
              initialVolume={1}
              spaceKeyToPlayOrPause={false}
              clickToPlay
              renderPoster={poster ? renderPoster : undefined}
              showPosterWhenUnplayed={poster}
              acknowledgeRemotionLicense
            />
          </div>
          <PlayerBar player={player} stage={stage} frames={frames} startFrame={startFrame} name={symbol} onSeek={hidePoster} />
        </div>
      </div>
      <div>
        <Title className="fixture-name">{symbol}</Title>
        <div className="fixture-meta">
          <p className="sub">
            {shownName(clip.pool.name, 40)} on {shownName(clip.pool.dex)} · {new Date(clip.window.from * 1000).toISOString().slice(0, 10)}, {utc(clip.window.from)} to{' '}
            {utc(clip.window.to)} UTC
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
          <p className="hint part-hint">
            Pick a line to play the clip from there. Each tx link opens the trade behind that line on Solscan. Times are UTC. The trades come from CoinGecko&rsquo;s onchain
            API.
          </p>
          <ol className="timeline">
            {clip.lines.map((l, i) => (
              <li key={l.eventId} className={`event${tone(l.type)}${i === current ? ' on' : ''}`} aria-current={i === current ? 'true' : undefined}>
                <span className="event-time">{utc(l.ts)}</span>
                <div className="event-body">
                  <button type="button" className="event-main" onClick={(e) => seek(l.start, e)} title="Play from this line">
                    <span className="event-type">{l.type.replace(/_/g, ' ').toUpperCase()}</span>
                    <span className="event-text">{l.caption}</span>
                  </button>
                  <div className="txs">
                    {l.sigs.length === 0 ? <span className="sub">Counted across every trade in the window</span> : null}
                    {l.sigs.map((s) => (
                      <a key={s} className="tx" href={`https://solscan.io/tx/${s}`} target="_blank" rel="noreferrer">
                        tx {short(s)}
                        <span className="sr-only"> on Solscan (opens in a new tab)</span>
                      </a>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="clip-part">
          <Part className="label">Data by CoinGecko API</Part>
          <p className="hint part-hint">
            The trade record this clip was made from. The moments and every number in the commentary are worked out from this record and nothing else.
          </p>
          <DataSource clip={clip} facts={facts} />
        </section>

        <section className="clip-part">
          <Part className="label">Match report</Part>
          <p className="hint part-hint">
            The proof that this clip matches the trades. The trade record and the list of moments are each reduced to a fingerprint (a hash) and written to Solana in one
            transaction. If either is changed after that transaction, its hash no longer matches, and anyone can check.{' '}
            {clip.hashes.lines
              ? 'The captions are in it too, as a third hash.'
              : 'This clip was made before captions were hashed: its words are checked against the record when you verify it, but the report does not fix them.'}
          </p>
          <dl className="report">
            <dt>Trade record hash (SHA-256)</dt>
            <dd>{clip.hashes.record}</dd>
            <dt>Event list hash (SHA-256)</dt>
            <dd>{clip.hashes.events}</dd>
            {clip.hashes.lines ? (
              <>
                <dt>Caption hash (SHA-256)</dt>
                <dd>{clip.hashes.lines}</dd>
              </>
            ) : null}
            <dt>Onchain</dt>
            <dd>
              {clip.report ? (
                <>
                  <a
                    className="link"
                    href={`https://solscan.io/tx/${clip.report.signature}${clip.report.cluster === 'devnet' ? '?cluster=devnet' : ''}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Memo transaction on Solana {clip.report.cluster === 'devnet' ? 'devnet' : 'mainnet'}, signed by {clip.report.wallet}
                  </a>
                  <span className="sign-note report-note">
                    {clip.report.time
                      ? `Written ${new Date(clip.report.time * 1000).toISOString().slice(0, 19).replace('T', ' ')} UTC. The hashes have been fixed since then.`
                      : 'Its block time on Solscan is when the hashes were written.'}
                  </span>
                </>
              ) : (
                <ReportPending id={clip.id} />
              )}
            </dd>
            <SignClip id={clip.id} canSign={clip.report !== undefined} />
            <dt>Check it yourself</dt>
            <dd>
              npm run verify -- {origin}/clip/{clip.id}
              <span className="sign-note report-note">
                Run this in a copy of{' '}
                {repo ? (
                  <a className="link" href={repo} target="_blank" rel="noreferrer">
                    the On Comms code
                    <span className="sr-only"> on GitHub (opens in a new tab)</span>
                  </a>
                ) : (
                  'the On Comms code'
                )}
                . It recomputes the hashes, checks each caption against the facts of its moment, reads the report from Solana and checks a sample of the trades there.
              </span>
            </dd>
          </dl>
        </section>
      </div>
    </div>
  );
}
