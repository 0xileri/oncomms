import { randomBytes } from 'node:crypto';
import { buildClip } from '../core/clip';
import { loadCrowdSounds, mixCrowd } from '../core/crowd';
import { CoinGeckoClient } from '../core/coingecko';
import { detect } from '../core/detect';
import { buildRecord } from '../core/record';
import { loadWallet, memoFor, rpcUrl, writeReport } from '../core/report';
import { writeScript } from '../core/script';
import { joinLines, speak, toWav, trimSilence } from '../core/voice';
import { canRender, renderClip } from './render';
import type { ClipData } from '../core/clip-types';
import { getClip, getStatus, saveFile, saveStatus, type ClipStatus, type Stage, type VideoFormat } from './store';

const MIN_LINES = 3;
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function validAddress(address: string): boolean {
  return ADDRESS.test(address);
}

/** A problem the person can do something about. Its message is shown as is. */
export class MatchError extends Error {}

interface Job {
  status: ClipStatus;
  /** Set when only the video is missing: the clip itself already exists. */
  renderOnly?: boolean;
}

interface Queue {
  running: boolean;
  /** The clip being made right now. */
  current: string | null;
  jobs: Job[];
  /** Recent requests, so the same match is not made twice. */
  recent: Map<string, { id: string; at: number }>;
}

// One queue per process, kept across module reloads.
const g = globalThis as unknown as { __oncommsQueue?: Queue };
const queue: Queue = (g.__oncommsQueue ??= { running: false, current: null, jobs: [], recent: new Map() });

const REUSE_SECONDS = 180;

/** Start making a clip. Returns its id at once; the work runs in the background. */
export async function callTheMatch(address: string, minutes: number): Promise<{ id: string; reused: boolean }> {
  const key = `${address}:${minutes}`;
  const now = Math.floor(Date.now() / 1000);
  const hit = queue.recent.get(key);
  if (hit && now - hit.at < REUSE_SECONDS) return { id: hit.id, reused: true };

  const id = `m${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  const status: ClipStatus = {
    id,
    stage: 'queued',
    message: queue.running || queue.jobs.length > 0 ? `Waiting for ${queue.jobs.length + (queue.running ? 1 : 0)} match ahead of this one` : 'Starting',
    input: { address, minutes },
    video: { portrait: 'pending', landscape: 'pending' },
    timings: {},
    createdAt: now,
    updatedAt: now,
  };
  await saveStatus(status);
  queue.recent.set(key, { id, at: now });
  queue.jobs.push({ status });
  void drain();
  return { id, reused: false };
}

/** Whether a clip is waiting or being made in this process. */
export function isActive(id: string): boolean {
  return queue.current === id || queue.jobs.some((j) => j.status.id === id);
}

/**
 * Look up a clip's status, and put right the two cases a saved status cannot
 * know about: work that a restart interrupted, and a sample with no video yet.
 */
export async function currentStatus(id: string): Promise<ClipStatus | null> {
  const status = await getStatus(id);
  if (!status) return null;
  if (isActive(id)) return status;
  if (status.stage !== 'done' && status.stage !== 'failed') {
    const hadClip = (await getClip(id)) !== null;
    status.stage = hadClip ? 'done' : 'failed';
    status.message = hadClip ? 'Ready. The video render was interrupted.' : 'This clip was interrupted by a restart. Call the match again.';
    for (const f of ['portrait', 'landscape'] as VideoFormat[]) if (status.video[f] === 'pending') status.video[f] = 'failed';
    await saveStatus(status);
    return status;
  }
  // A saved video goes out of date when a deploy changes a sample's clip, or changes how any video looks.
  const clip = await getClip(id);
  const stale = clip !== null && status.stage === 'done' && !status.sample && status.renderedFor !== versionOf(clip);
  if (((status.sample && status.video.portrait !== 'ready') || stale) && (await canRender())) {
    const now = Math.floor(Date.now() / 1000);
    const queued: ClipStatus = { ...status, sample: undefined, stage: 'rendering', message: 'Rendering the video', video: { portrait: 'pending', landscape: 'pending' }, createdAt: now };
    await saveStatus(queued);
    queue.jobs.push({ status: queued, renderOnly: true });
    void drain();
    return queued;
  }
  return status;
}

export function queueLength(): number {
  return queue.jobs.length + (queue.running ? 1 : 0);
}

async function drain(): Promise<void> {
  if (queue.running) return;
  queue.running = true;
  try {
    for (let next = queue.jobs.shift(); next; next = queue.jobs.shift()) {
      const job = next.status;
      queue.current = job.id;
      try {
        if (next.renderOnly) {
          const clip = await getClip(job.id);
          if (!clip) throw new Error('Clip not found');
          await renderBoth(job, clip);
          job.stage = 'done';
          job.message = 'Ready';
          await saveStatus(job);
        } else {
          await run(job);
        }
      } catch (err) {
        job.stage = 'failed';
        job.message = err instanceof MatchError ? err.message : 'Something went wrong while making this clip.';
        job.error = err instanceof Error ? err.message : String(err);
        if (job.video.portrait === 'pending') job.video.portrait = 'failed';
        if (job.video.landscape === 'pending') job.video.landscape = 'failed';
        await saveStatus(job).catch(() => {});
        console.error(`[clip ${job.id}] failed:`, err);
      }
    }
  } finally {
    queue.current = null;
    queue.running = false;
  }
}

/**
 * The look of the rendered video. Raise it whenever src/video/Clip.tsx changes what the video
 * looks like, so MP4s rendered with the old look are rendered again the next time their clip is opened.
 */
const VIDEO_LOOK = 2;

function versionOf(clip: ClipData): string {
  return `${clip.hashes.events}:${clip.durationSeconds}${clip.crowd ? ':crowd' : ''}:look${VIDEO_LOOK}`;
}

async function renderBoth(status: ClipStatus, clip: ClipData): Promise<void> {
  status.renderedFor = versionOf(clip);
  for (const format of ['portrait', 'landscape'] as VideoFormat[]) {
    const started = Date.now();
    try {
      await renderClip(clip, format);
      status.video[format] = 'ready';
    } catch (err) {
      status.video[format] = 'failed';
      status.error = err instanceof Error ? err.message : String(err);
      console.error(`[clip ${status.id}] ${format} render failed:`, err);
    }
    status.timings[`render_${format}`] = Math.round((Date.now() - started) / 100) / 10;
    await saveStatus(status);
  }
}

async function run(status: ClipStatus): Promise<void> {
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

  // 1. Record.
  await step('recording', 'Fetching the trades');
  const client = new CoinGeckoClient();
  let isPool = true;
  try {
    await client.get(`/networks/solana/pools/${input.address}`);
  } catch {
    isPool = false;
  }
  let record;
  const chain = { rpc: rpcUrl('mainnet-beta'), rpcTimeoutMs: 12_000 };
  try {
    record = await buildRecord(client, isPool ? { pool: input.address, minutes: input.minutes, ...chain } : { token: input.address, minutes: input.minutes, ...chain });
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (/No pool found|404|not in pool/i.test(text)) throw new MatchError('No Solana pool was found for that address. Paste a token mint or a pool address.');
    if (/No complete trade history/i.test(text)) throw new MatchError('There is no complete trade history for that window yet.');
    throw err;
  }
  await saveFile(id, 'record.json', JSON.stringify(record) + '\n');

  // 2. Events.
  await step('detecting', 'Finding the moments that matter');
  const list = detect(record);
  await saveFile(id, 'events.json', JSON.stringify(list, null, 1) + '\n');
  if (list.selected.length < MIN_LINES) {
    throw new MatchError('Not enough happened in that window to call a match. Try a busier token or a longer window.');
  }

  // 3. Script.
  await step('writing', 'Writing the commentary and checking every number');
  const script = await writeScript(list);
  await saveFile(id, 'script.json', JSON.stringify(script, null, 1) + '\n');
  if (script.lines.length < MIN_LINES) throw new MatchError('Too few lines passed the fact check to make a clip from this window.');

  // 4. Voice.
  await step('voicing', 'Recording the voice');
  const parts = [];
  for (const line of script.lines) {
    parts.push({ eventId: line.eventId, pcm: trimSilence(await speak(line.spoken)) });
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

  // 6. Match report on Solana. The clip is already playable; a failure here does not lose it.
  const wallet = loadWallet();
  if (wallet) {
    await step('reporting', 'Writing the match report to Solana');
    try {
      clip.report = await writeReport(memoFor(clip, record.window), wallet);
      await saveFile(id, 'clip.json', JSON.stringify(clip, null, 1) + '\n');
    } catch (err) {
      console.error(`[clip ${id}] match report failed:`, err);
    }
  }

  // 7. Video.
  if (!(await canRender())) {
    status.video = { portrait: 'failed', landscape: 'failed' };
    await step('done', 'Ready. Video files are not available on this server.');
    return;
  }
  await step('rendering', 'Rendering the video');
  await renderBoth(status, clip);
  await step('done', 'Ready');
}
