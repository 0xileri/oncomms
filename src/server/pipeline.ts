import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildClip } from '../core/clip';
import { loadCrowdSounds, mixCrowd } from '../core/crowd';
import { CoinGeckoClient, CoinGeckoError } from '../core/coingecko';
import { detect } from '../core/detect';
import { buildRecord } from '../core/record';
import { loadWallet, memoFor, rpcUrl, writeReport } from '../core/report';
import { writeScript } from '../core/script';
import { joinLines, speak, toWav, trimSilence, type Pcm } from '../core/voice';
import type { ClipData } from '../core/clip-types';
import { newClaim } from './claims';
import { sleep, within } from './deadline';
import { forgetClip, recentClip, release, rememberClip, reserve } from './limits';
import { canRender, renderClip } from './render';
import { findReport, warnIfWalletLow } from './reports';
import { DATA_DIR, getClip, getStatus, isSample, madeAt, recordFile, sampleIds, saveFile, saveStatus, updateStatus, type ClipStatus, type Stage, type VideoFormat } from './store';

const MIN_LINES = 3;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const FORMATS: VideoFormat[] = ['portrait', 'landscape'];

/** Clips that may wait for their turn. A new one is refused while this many are waiting. */
const MAX_WAITING = 6;
/**
 * How many times a render of one version of a clip's video may fail before it is left as failed,
 * and how many times it may be started at all. A start that a restart or redeploy cut off is not a
 * failure, so it has the higher limit, which still stops a render that takes the server down each time.
 */
const MAX_RENDER_FAILURES = 2;
const MAX_RENDER_STARTS = 5;
/** How many times a match report is tried, and the shortest wait between tries. */
const MAX_REPORT_ATTEMPTS = 4;
const REPORT_GAP_SECONDS = 90;
/**
 * A window ends this long before the request, so trades the data provider
 * has not listed yet are not missing from its last seconds.
 */
const SETTLE_SECONDS = 60;
/** How long after the first request the start-up work begins: the server must be answering before a render asks it for audio. */
const START_DELAY_MS = 20_000;

// The longest each step may take before the clip is given up and the next one starts.
const LIMIT = { lookup: 90_000, record: 180_000, script: 240_000, line: 45_000, report: 60_000, find: 30_000 };

export function validAddress(address: string): boolean {
  return ADDRESS.test(address);
}

/** A problem the person can do something about. Its message is shown as is. */
export class MatchError extends Error {}

interface MakeJob {
  status: ClipStatus;
  /** Set once the script model has been called: from then on the site has paid for this clip. */
  paid?: boolean;
  /** Set when the caller was told the clip could not be saved after its turn had already begun: it is given up at once. */
  cancelled?: boolean;
}

interface RenderJob {
  id: string;
  /** The clip's first video, as opposed to a new render of one that already has files. */
  first: boolean;
}

interface Queues {
  /** Clips being made, one at a time. */
  making: boolean;
  current: string | null;
  jobs: MakeJob[];
  /** Videos being rendered, one at a time, apart from the clips so a render never holds up a new clip. */
  rendering: boolean;
  renders: RenderJob[];
  /** Clips with a render waiting or running. */
  renderIds: Set<string>;
  /** Clips whose match report is being written again right now. */
  reports: Set<string>;
  started: boolean;
  /** How the last video render in this process ended, for the health check. */
  lastRender?: { ok: boolean; at: number; error?: string };
}

// One set of queues per process, kept across module reloads.
const g = globalThis as unknown as { __oncommsQueues?: Queues };
const q: Queues = (g.__oncommsQueues ??= { making: false, current: null, jobs: [], rendering: false, renders: [], renderIds: new Set(), reports: new Set(), started: false });

const NOT_COUNTED = ' This try did not count against your daily limit.';

function waitingMessage(ahead: number): string {
  if (ahead <= 0) return 'Starting';
  return `Waiting for ${ahead} ${ahead === 1 ? 'match' : 'matches'} ahead of this one`;
}

/** `claim` is the secret that lets the browser that asked for a new clip sign it later. It is given out here and nowhere else. */
export type Called = { id: string; reused: boolean; claim?: string } | { refused: string; code: 429 | 503 };

/**
 * Start making a clip. Returns its id at once; the work runs in the background.
 * The duplicate check, the limits and the place in the queue are all taken
 * before anything is awaited, so requests arriving together cannot slip past them.
 */
export async function callTheMatch(address: string, minutes: number, visitor: string): Promise<Called> {
  startBackgroundWork();
  const key = `${address}:${minutes}`;
  const now = Math.floor(Date.now() / 1000);
  const hit = recentClip(key, now);
  if (hit) return { id: hit, reused: true };
  if (q.jobs.length >= MAX_WAITING) return { refused: 'Too many matches are waiting right now. Try again in a few minutes.', code: 429 };
  const held = reserve(visitor);
  if ('reason' in held) return { refused: held.reason, code: 429 };

  const id = `m${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const claim = newClaim();
  const status: ClipStatus = {
    id,
    stage: 'queued',
    message: waitingMessage(q.jobs.length + (q.current ? 1 : 0)),
    input: { address, minutes },
    video: { portrait: 'pending', landscape: 'pending' },
    timings: {},
    createdAt: now,
    updatedAt: now,
    visitor: held.key,
    claim: claim.hash,
  };
  const job: MakeJob = { status };
  rememberClip(key, id, now);
  q.jobs.push(job);
  try {
    await saveStatus(status);
  } catch (err) {
    // Usually a full or missing data folder. Nothing was spent, so nothing is counted.
    console.error(`[clip ${id}] could not be saved:`, err);
    const at = q.jobs.indexOf(job);
    if (at === -1) {
      // Its turn began during the save. The clip is given up there, and the try is given back there, once.
      job.cancelled = true;
    } else {
      q.jobs.splice(at, 1);
      forgetClip(id);
      release(held.key, 'both');
    }
    return { refused: 'This server cannot save new clips right now. Try again later.', code: 503 };
  }
  void drain();
  return { id, reused: false, claim: claim.secret };
}

/** Whether a clip is waiting or being made in this process. */
export function isActive(id: string): boolean {
  return q.current === id || q.jobs.some((j) => j.status.id === id);
}

/** Clips waiting or being made, and videos waiting or being rendered. */
export function queueLengths(): { clips: number; renders: number } {
  return { clips: q.jobs.length + (q.making ? 1 : 0), renders: q.renderIds.size };
}

/** How the last video render since the server started ended, or null when none has finished yet. */
export function lastRender(): { ok: boolean; at: number } | null {
  // The error text stays in the log and on the clip's status: this is shown to anyone.
  return q.lastRender ? { ok: q.lastRender.ok, at: q.lastRender.at } : null;
}

/** Whether a version of a clip's video may be rendered (again): not after too many failures or too many starts. */
function rendersLeft(status: ClipStatus, target: string): boolean {
  if (status.renderTarget !== target) return true;
  return (status.renderFailures ?? 0) < MAX_RENDER_FAILURES && (status.renderAttempts ?? 0) < MAX_RENDER_STARTS;
}

export function queueLength(): number {
  return queueLengths().clips;
}

/**
 * The look of the rendered video. Raise it whenever src/video/Clip.tsx changes what the video
 * looks like, so MP4s rendered with the old look are rendered again: the samples when the
 * server starts, any other clip the next time it is opened.
 */
const VIDEO_LOOK = 3;

function versionOf(clip: ClipData): string {
  return `${clip.hashes.events}:${clip.durationSeconds}${clip.crowd ? ':crowd' : ''}:look${VIDEO_LOOK}`;
}

/** Whether a format's file on disk was rendered from this version of the clip. */
function isCurrent(status: ClipStatus, format: VideoFormat, target: string): boolean {
  return status.video[format] === 'ready' && (status.rendered?.[format] ?? status.renderedFor) === target;
}

function settled(stage: Stage): boolean {
  return stage === 'done' || stage === 'failed';
}

/**
 * Look up a clip's status, and put right what a saved status cannot know
 * about: its place in the queue, work that a restart cut off, a video that is
 * missing or out of date, and a match report that still has to be written.
 */
export async function currentStatus(id: string): Promise<ClipStatus | null> {
  startBackgroundWork();
  let status = await getStatus(id);
  if (!status) return null;
  const waiting = q.jobs.findIndex((j) => j.status.id === id);
  if (waiting !== -1) return { ...status, message: waitingMessage(waiting + (q.current ? 1 : 0)) };
  if (q.current === id) return status;

  if (!settled(status.stage) && status.stage !== 'rendering') status = (await cutOff(id)) ?? status;
  const clip = await getClip(id);
  if (!clip) return status;

  const target = versionOf(clip);
  const todo = FORMATS.filter((f) => !isCurrent(status!, f, target));
  if (todo.length > 0 && rendersLeft(status, target) && (await canRender())) {
    // Checked and queued in one step, so two requests arriving together queue one render.
    if (queueRender(id, status.stage === 'rendering')) {
      // A file that exists stays on offer until the new one replaces it; only a missing one shows as on its way.
      status =
        (await updateStatus(id, (s) => {
          const missing = todo.filter((f) => s.video[f] === 'failed');
          for (const f of missing) s.video[f] = 'pending';
          return missing.length > 0;
        })) ?? status;
    }
  } else if (!q.renderIds.has(id) && (status.stage === 'rendering' || FORMATS.some((f) => status!.video[f] === 'pending'))) {
    // Nothing is rendering this clip and nothing will: say so instead of waiting for ever.
    status = (await updateStatus(id, (s) => (q.renderIds.has(id) ? false : finishRender(s, target)))) ?? status;
  }
  reportIfOwed(status, clip);
  return status;
}

/** A clip that was being made when the server restarted: playable if its clip was saved, lost if not. */
async function cutOff(id: string): Promise<ClipStatus | null> {
  const hadClip = (await getClip(id)) !== null;
  let lost = false;
  let giveBack: string | undefined;
  const status = await updateStatus(id, (s) => {
    // Read again here: the clip may have moved on, or finished, since the caller looked.
    if (settled(s.stage) || s.stage === 'rendering' || isActive(id)) return false;
    if (hadClip) {
      s.stage = 'rendering';
      s.message = 'Rendering the video';
      delete s.visitor;
      return true;
    }
    lost = true;
    giveBack = undefined;
    s.stage = 'failed';
    s.message = 'This clip was interrupted by a restart. Call the match again.';
    for (const f of FORMATS) if (s.video[f] === 'pending') s.video[f] = 'failed';
    if (s.visitor) {
      giveBack = s.visitor;
      delete s.visitor;
      s.message += NOT_COUNTED;
    }
    return true;
  });
  // Only once the status is saved without the visitor: a save that fails must not give the try back on every look.
  if (giveBack) release(giveBack, 'visitor');
  if (lost) forgetClip(id);
  return status;
}

async function drain(): Promise<void> {
  if (q.making) return;
  q.making = true;
  try {
    for (let job = q.jobs.shift(); job; job = q.jobs.shift()) {
      q.current = job.status.id;
      try {
        await run(job);
      } catch (err) {
        await fail(job, err);
      }
      q.current = null;
    }
  } finally {
    q.current = null;
    q.making = false;
  }
}

/** Record a failed clip, give the try back, and let the same match be asked for again. */
async function fail(job: MakeJob, err: unknown): Promise<void> {
  const status = job.status;
  const cause = err instanceof MatchError && err.cause !== undefined ? err.cause : err;
  status.stage = 'failed';
  status.message = err instanceof MatchError ? err.message : 'Something went wrong while making this clip.';
  status.error = cause instanceof Error ? cause.message : String(cause);
  for (const f of FORMATS) if (status.video[f] === 'pending') status.video[f] = 'failed';
  if (status.visitor) {
    // The visitor got no clip, so their try comes back. The day's total comes back only if nothing was paid for.
    release(status.visitor, job.paid ? 'visitor' : 'both');
    delete status.visitor;
    status.message += NOT_COUNTED;
  }
  forgetClip(status.id);
  await saveStatus(status).catch(() => {});
  console.error(`[clip ${status.id}] failed:`, cause);
}

const TEMPORARY = /\b(429|5\d\d)\b|took too long|timed out|timeout|aborted|fetch failed|network|socket|ECONN|ETIMEDOUT|EAI_AGAIN/i;

function isTemporary(err: unknown): boolean {
  return TEMPORARY.test(err instanceof Error ? `${err.name} ${err.message}` : String(err));
}

/** Voice one line. A busy or dropped speech service is tried again before the clip is given up. */
async function speakLine(text: string): Promise<Pcm> {
  for (let attempt = 1; ; attempt++) {
    try {
      // The tries are counted here, so the speech call itself does not repeat them.
      return await within(speak(text, { retries: 0 }), LIMIT.line, 'The speech service');
    } catch (err) {
      if (!isTemporary(err)) throw err;
      if (attempt >= 3) throw new MatchError('The voice service is not answering right now. Try again in a few minutes.', { cause: err });
      await sleep(1500 * attempt);
    }
  }
}

async function run(job: MakeJob): Promise<void> {
  const status = job.status;
  const { id, input } = status;
  let mark = Date.now();
  const step = async (stage: Stage, message: string): Promise<void> => {
    const now = Date.now();
    if (status.stage !== 'queued') status.timings[status.stage] = Math.round((now - mark) / 100) / 10;
    mark = now;
    status.stage = stage;
    status.message = message;
    await saveStatus(status);
  };
  const dataTrouble = (err: unknown): MatchError => new MatchError('The trade data service is not answering right now. Try again in a few minutes.', { cause: err });

  // 1. Record.
  await step('recording', 'Fetching the trades');
  if (job.cancelled) throw new MatchError('This clip could not be saved.');
  // Aborted when a step is given up, so its abandoned work stops calling the data and model services.
  const stop = new AbortController();
  const client = new CoinGeckoClient({ signal: stop.signal });
  let isPool = true;
  try {
    await within(client.get(`/networks/solana/pools/${input.address}`), LIMIT.lookup, 'The pool lookup');
  } catch (err) {
    // Only "no such pool" means the address is a token. Anything else is trouble on the way, not a wrong address.
    if (!(err instanceof CoinGeckoError && err.status === 404)) {
      stop.abort();
      throw isTemporary(err) ? dataTrouble(err) : err;
    }
    isPool = false;
  }
  let record;
  const window = { minutes: input.minutes, to: Math.floor(Date.now() / 1000) - SETTLE_SECONDS };
  const chain = { rpc: rpcUrl('mainnet-beta'), rpcTimeoutMs: 12_000 };
  try {
    record = await within(buildRecord(client, isPool ? { pool: input.address, ...window, ...chain } : { token: input.address, ...window, ...chain }), LIMIT.record, 'Fetching the trades');
  } catch (err) {
    stop.abort();
    const text = err instanceof Error ? err.message : String(err);
    if (/No pool found|\b404\b|not in pool/i.test(text)) throw new MatchError('No Solana pool was found for that address. Paste a token mint or a pool address.', { cause: err });
    if (/No complete trade history/i.test(text)) throw new MatchError('There is no complete trade history for that window yet.', { cause: err });
    throw isTemporary(err) ? dataTrouble(err) : err;
  }
  await saveFile(id, 'record.json', JSON.stringify(record) + '\n');

  // 2. Events.
  await step('detecting', 'Finding the moments that matter');
  const list = detect(record);
  await saveFile(id, 'events.json', JSON.stringify(list, null, 1) + '\n');
  if (list.selected.length < MIN_LINES) {
    throw new MatchError('Not enough happened in that window to call a match. Try a busier token or a longer window.');
  }

  // 3. Script. The first step the site pays for.
  await step('writing', 'Writing the commentary and checking every number');
  job.paid = true;
  const script = await within(writeScript(list, { signal: stop.signal, deadline: Date.now() + LIMIT.script }), LIMIT.script, 'Writing the commentary').catch((err) => {
    stop.abort();
    throw err;
  });
  await saveFile(id, 'script.json', JSON.stringify(script, null, 1) + '\n');
  // A moment the clip was meant to have and has no line for, or only a plain line: say so in the log.
  for (const d of script.dropped) console.error(`[clip ${id}] NO LINE for ${d.eventId} after ${script.attempts} model call(s): ${d.problems.join('; ')}`);
  for (const t of script.templated ?? []) console.warn(`[clip ${id}] plain line used for ${t.eventId}: ${t.problems.join('; ')}`);
  if (script.stopped) console.warn(`[clip ${id}] rewriting ended early: ${script.stopped}`);
  if (script.lines.length < MIN_LINES) throw new MatchError('Too few lines passed the fact check to make a clip from this window.');

  // 4. Voice.
  await step('voicing', 'Recording the voice');
  const parts = [];
  for (const line of script.lines) {
    parts.push({ eventId: line.eventId, pcm: trimSilence(await speakLine(line.spoken)) });
  }
  const { pcm, timings } = joinLines(parts);

  // 5. Clip, with the crowd under the voice. From here the web player can show it.
  const clip = buildClip(id, record, script, timings, `/api/clips/${id}/audio`);
  let audio = pcm;
  if (process.env.ONCOMMS_CROWD !== 'off') {
    try {
      audio = mixCrowd(pcm, clip, list, await loadCrowdSounds());
      clip.crowd = true;
    } catch (err) {
      console.error(`[clip ${id}] crowd mix failed, using the voice alone:`, err);
    }
  }
  await saveFile(id, 'audio.wav', toWav(audio));
  await saveFile(id, 'clip.json', JSON.stringify(clip, null, 1) + '\n');
  // The visitor has their clip: the try is used and nothing is left to give back.
  delete status.visitor;

  // 6. Match report on Solana. The clip is already playable; a failure here does not lose it.
  // It is recorded on the status and the report is tried again later.
  const at = Math.floor(Date.now() / 1000);
  try {
    const wallet = loadWallet();
    if (wallet) {
      await step('reporting', 'Writing the match report to Solana');
      status.matchReport = { state: 'retrying', attempts: 1, at };
      clip.report = await within(writeReport(memoFor(clip, record.window), wallet), LIMIT.report, 'Writing the match report');
      await saveFile(id, 'clip.json', JSON.stringify(clip, null, 1) + '\n');
      status.matchReport = { state: 'written', attempts: 1, at };
    }
  } catch (err) {
    // A try that failed before it began (a wallet that cannot be read) is a try all the same, so the tries run out.
    status.matchReport ??= { state: 'retrying', attempts: 1, at };
    status.error = `Match report: ${err instanceof Error ? err.message : String(err)}`;
    console.error(`[clip ${id}] match report failed, it will be tried again:`, err);
    reportLater(id);
  }

  // 7. Video, on its own queue: the next clip does not wait for these files.
  if (!(await canRender())) {
    status.video = { portrait: 'failed', landscape: 'failed' };
    await step('done', 'Ready. Video files are not available on this server.');
    return;
  }
  await step('rendering', 'Rendering the video');
  queueRender(id, true);
}

/**
 * Put a clip's video on the render queue, unless it is there already. First
 * videos go ahead of new renders of clips that already have files.
 */
function queueRender(id: string, first: boolean): boolean {
  if (q.renderIds.has(id)) return false;
  q.renderIds.add(id);
  const job: RenderJob = { id, first };
  const at = first ? q.renders.findIndex((j) => !j.first) : -1;
  if (at === -1) q.renders.push(job);
  else q.renders.splice(at, 0, job);
  void drainRenders();
  return true;
}

async function drainRenders(): Promise<void> {
  if (q.rendering) return;
  q.rendering = true;
  try {
    for (let job = q.renders.shift(); job; job = q.renders.shift()) {
      try {
        await renderJob(job);
      } catch (err) {
        console.error(`[clip ${job.id}] render job failed:`, err);
      } finally {
        q.renderIds.delete(job.id);
      }
    }
  } finally {
    q.rendering = false;
  }
}

/** Close a status once no render is running for it: a clip that was waiting for its video is done. */
function finishRender(status: ClipStatus, target: string): boolean {
  const before = JSON.stringify([status.stage, status.video, status.renderedFor]);
  for (const f of FORMATS) if (status.video[f] === 'pending') status.video[f] = 'failed';
  if (FORMATS.every((f) => isCurrent(status, f, target))) status.renderedFor = target;
  if (!settled(status.stage)) {
    status.stage = 'done';
    status.message = FORMATS.every((f) => status.video[f] === 'ready') ? 'Ready' : 'Ready. A video file could not be made.';
  }
  return before !== JSON.stringify([status.stage, status.video, status.renderedFor]);
}

/**
 * Render the formats that are missing or out of date. The start is counted and
 * saved before the render begins, so a render that takes the server down with
 * it is not started again and again; a render that fails is counted apart, so
 * restarts during a render do not use up its tries. Each file's result is
 * saved as it lands.
 */
async function renderJob(job: RenderJob): Promise<void> {
  const { id } = job;
  const clip = await getClip(id);
  if (!clip) return;
  const target = versionOf(clip);
  let todo: VideoFormat[] = [];
  const begun = await updateStatus(id, (s) => {
    todo = FORMATS.filter((f) => !isCurrent(s, f, target));
    if (todo.length === 0) return false;
    if (s.renderTarget !== target) {
      s.renderTarget = target;
      s.renderAttempts = 0;
      s.renderFailures = 0;
    }
    if (!rendersLeft(s, target)) {
      todo = [];
      return false;
    }
    s.renderAttempts = (s.renderAttempts ?? 0) + 1;
    for (const f of todo) if (s.video[f] !== 'ready') s.video[f] = 'pending';
    return true;
  });
  if (!begun) return;
  if (todo.length === 0) {
    await updateStatus(id, (s) => finishRender(s, target));
    return;
  }

  let failed = false;
  for (const format of todo) {
    const started = Date.now();
    let problem: string | null = null;
    try {
      await renderClip(clip, format);
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
      console.error(`[clip ${id}] ${format} render failed:`, err);
    }
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    q.lastRender = { ok: problem === null, at: Math.floor(Date.now() / 1000), ...(problem === null ? {} : { error: problem.slice(0, 300) }) };
    // One failure per job, however many of its files failed.
    const firstFailure = problem !== null && !failed;
    if (problem !== null) failed = true;
    await updateStatus(id, (s) => {
      if (problem === null) {
        s.video[format] = 'ready';
        s.rendered = { ...s.rendered, [format]: target };
        // The time of the clip's first video is kept; later renders are timed apart from it.
        const firstTime = job.first && s.timings[`render_${format}`] === undefined;
        s.timings[firstTime ? `render_${format}` : `rerender_${format}`] = seconds;
      } else {
        if (s.video[format] === 'pending') s.video[format] = 'failed';
        s.error = problem;
        if (firstFailure && s.renderTarget === target) s.renderFailures = (s.renderFailures ?? 0) + 1;
      }
    });
  }
  await updateStatus(id, (s) => finishRender(s, target));
}

/** Try the match report again after a wait. */
function reportLater(id: string): void {
  setTimeout(() => void tryReport(id), REPORT_GAP_SECONDS * 1000).unref();
}

/** Whether a clip has no match report, tries are left, and the last try is long enough ago. */
function owesReport(status: ClipStatus, clip: ClipData): boolean {
  if (!process.env.ONCOMMS_WALLET_SECRET?.trim()) return false;
  if (clip.report || status.sample || (!settled(status.stage) && status.stage !== 'rendering') || status.stage === 'failed') return false;
  if ((status.matchReport?.attempts ?? 0) >= MAX_REPORT_ATTEMPTS) return false;
  return Math.floor(Date.now() / 1000) - (status.matchReport?.at ?? 0) >= REPORT_GAP_SECONDS;
}

/** Start writing a clip's match report if it is owed. */
function reportIfOwed(status: ClipStatus, clip: ClipData): void {
  if (owesReport(status, clip)) void tryReport(status.id);
}

/**
 * Write a clip's match report when the first try failed or never happened.
 * The chain is searched first, so a report that did land is taken up rather
 * than written twice. Every try is counted on the status before anything that
 * can fail, so the tries stop at a limit whatever goes wrong.
 */
async function tryReport(id: string): Promise<void> {
  if (q.reports.has(id) || isActive(id)) return;
  q.reports.add(id);
  let attempts = 0;
  let counted = false;
  try {
    const clip = await getClip(id);
    const status = await getStatus(id);
    if (!clip || !status || clip.report || (await isSample(id))) return;
    attempts = status.matchReport?.attempts ?? 0;
    if (attempts >= MAX_REPORT_ATTEMPTS) return;
    // No wallet is set: no report is owed, and this is not a try.
    if (!process.env.ONCOMMS_WALLET_SECRET?.trim()) return;
    attempts++;
    const at = Math.floor(Date.now() / 1000);
    await updateStatus(id, (s) => {
      s.matchReport = { state: 'retrying', attempts, at };
    });
    counted = true;
    const wallet = loadWallet();
    if (!wallet) throw new Error('The On Comms wallet could not be loaded');
    const file = await recordFile(id);
    if (!file) throw new Error('The trade record this clip was made from is missing');
    const { window } = JSON.parse(await readFile(file, 'utf8')) as { window: { from: number; to: number } };
    const memo = memoFor(clip, window);
    const report = (await within(findReport(memo, wallet), LIMIT.find, 'Looking for the match report')) ?? (await within(writeReport(memo, wallet), LIMIT.report, 'Writing the match report'));
    // Read again: the clip file is the one thing that must not lose a change made meanwhile.
    const latest = (await getClip(id)) ?? clip;
    latest.report = report;
    await saveFile(id, 'clip.json', JSON.stringify(latest, null, 1) + '\n');
    await updateStatus(id, (s) => {
      s.matchReport = { state: 'written', attempts, at };
    });
    console.log(`[clip ${id}] match report written on try ${attempts}.`);
  } catch (err) {
    console.error(`[clip ${id}] match report failed (try ${attempts} of ${MAX_REPORT_ATTEMPTS}):`, err);
    const more = attempts < MAX_REPORT_ATTEMPTS;
    await updateStatus(id, (s) => {
      s.matchReport = { state: more ? 'retrying' : 'failed', attempts, at: Math.floor(Date.now() / 1000) };
      s.error = `Match report: ${err instanceof Error ? err.message : String(err)}`;
    }).catch(() => {});
    // Tried again by itself only when this try was saved; otherwise the count on disk would never reach the limit.
    if (more && counted) reportLater(id);
  } finally {
    q.reports.delete(id);
  }
}

/**
 * Work that does not wait for a visitor, begun once per process shortly after
 * the server starts answering: the samples get videos in the current look,
 * and recent clips that a restart cut off, or that still owe a match report,
 * are picked up again.
 */
export function startBackgroundWork(): void {
  if (q.started || process.env.VITEST || process.env.NEXT_PHASE === 'phase-production-build') return;
  q.started = true;
  setTimeout(() => {
    void (async () => {
      try {
        const wallet = loadWallet();
        if (wallet) await within(warnIfWalletLow(wallet), 20_000, 'Reading the wallet balance');
      } catch (err) {
        console.error('[report] the On Comms wallet could not be checked:', err instanceof Error ? err.message : err);
      }
      try {
        // Samples first. Their renders go on the render queue, one at a time.
        for (const id of await sampleIds()) await currentStatus(id);
        let ids: string[] = [];
        try {
          ids = await readdir(path.join(DATA_DIR, 'clips'));
        } catch {
          // No clips have been made yet.
        }
        const newest = ids
          .filter((id) => madeAt(id) !== null)
          .sort((a, b) => madeAt(b)! - madeAt(a)!)
          .slice(0, 40);
        for (const id of newest) {
          const status = await getStatus(id);
          if (!status || status.stage === 'failed') continue;
          if (!settled(status.stage)) {
            await currentStatus(id);
          } else {
            // One after another, so many owed reports do not reach the Solana node at the same moment.
            const clip = await getClip(id);
            if (clip && owesReport(status, clip)) {
              console.log(`[start] clip ${id} has no match report yet; writing it to Solana now.`);
              await tryReport(id);
            }
          }
        }
      } catch (err) {
        console.error('[start] the start-up work failed:', err);
      }
    })();
  }, START_DELAY_MS).unref();
}
