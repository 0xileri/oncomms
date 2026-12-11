import { link, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ClipData } from '../core/clip-types';

/** Clips made on the site live here. On Railway this is a mounted volume. An empty DATA_DIR means the default. */
export const DATA_DIR = process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data');
/** Sample clips shipped with the repo. */
const SAMPLES_DIR = path.join(process.cwd(), 'samples');
/** The sample shown first on the home page, unless FEATURED_CLIP names another clip. */
const FEATURED_SAMPLE = 'collapse-cat';

export type Stage = 'queued' | 'recording' | 'detecting' | 'writing' | 'voicing' | 'reporting' | 'rendering' | 'done' | 'failed';
export type VideoFormat = 'portrait' | 'landscape';
export type VideoState = 'pending' | 'ready' | 'failed';

export interface ClipStatus {
  id: string;
  stage: Stage;
  /** A plain sentence for the person waiting. */
  message: string;
  error?: string;
  input: { address: string; minutes: number };
  video: Record<VideoFormat, VideoState>;
  /** Seconds each step took. A later render of the same clip is timed under rerender_<format>. */
  timings: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  /** True for a shipped sample that has no saved status yet. */
  sample?: boolean;
  /** Which version of the clip both video files were rendered from. */
  renderedFor?: string;
  /** Which version of the clip each video file on disk was rendered from. */
  rendered?: Partial<Record<VideoFormat, string>>;
  /**
   * The version a render was last started for, how many times it has been started, and how many
   * of those renders failed. A start that a restart cut off is counted as a start only.
   */
  renderTarget?: string;
  renderAttempts?: number;
  renderFailures?: number;
  /**
   * The match report on Solana, when a wallet is set: 'written', 'retrying'
   * after a failed try that will be repeated, or 'failed' once the tries ran out.
   */
  matchReport?: { state: 'written' | 'retrying' | 'failed'; attempts: number; at: number };
  /** SHA-256 of the secret handed to the browser that asked for the clip, which lets that browser sign it. Never sent to visitors. */
  claim?: string;
  /** An opaque key for who asked for the clip, kept until it can be played so a failed try can be given back. Never sent to visitors. */
  visitor?: string;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;
/** Ids of clips made from the form: 'm', the time in milliseconds in base 36, four hex digits. */
const MADE_ID = /^m([0-9a-z]{8,9})[0-9a-f]{4}$/;

export function validId(id: string): boolean {
  return ID.test(id);
}

/** When a clip made from the form was asked for, epoch seconds, read from its id. */
export function madeAt(id: string): number | null {
  const m = MADE_ID.exec(id);
  if (!m) return null;
  const ms = parseInt(m[1]!, 36);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export function madeDir(id: string): string {
  return path.join(DATA_DIR, 'clips', id);
}

/** Whether this id is one of the samples shipped with the repo. */
export async function isSample(id: string): Promise<boolean> {
  return validId(id) && (await exists(path.join(SAMPLES_DIR, id, 'clip.json')));
}

/**
 * One of a clip's files: looked for among the clips made on the site first,
 * then the shipped samples. A sample's rendered video lives with the made clips.
 */
export async function clipFile(id: string, name: string): Promise<string | null> {
  if (!validId(id)) return null;
  for (const dir of [madeDir(id), path.join(SAMPLES_DIR, id)]) {
    const file = path.join(dir, name);
    if (await exists(file)) return file;
  }
  return null;
}

async function readJson<T>(file: string | null): Promise<T | null> {
  if (!file) return null;
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Put a finished file in place. Retried briefly: on Windows a file that is being read cannot be replaced. */
export async function moveInto(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
}

// Kept once per process, however many copies of this module the server loads:
// two copies must not pick the same temporary name or take turns apart from each other.
const shared = ((globalThis as unknown as { __oncommsWrites?: { count: number; turns: Map<string, Promise<void>> } }).__oncommsWrites ??= { count: 0, turns: new Map() });

/** Write a file under another name, then rename it, so a reader never sees half of it. */
export async function writeAtomic(file: string, content: string | Buffer): Promise<void> {
  const partial = `${file}.${process.pid}.${++shared.count}.tmp`;
  try {
    await writeFile(partial, content);
    await moveInto(partial, file);
  } catch (err) {
    await unlink(partial).catch(() => {});
    throw err;
  }
}

// Changes to one clip's status happen one after another, in the order they were asked for.
const turns = shared.turns;

function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
  const result = (turns.get(id) ?? Promise.resolve()).then(work);
  const settled = result.then(
    () => {},
    () => {},
  );
  turns.set(id, settled);
  void settled.then(() => {
    if (turns.get(id) === settled) turns.delete(id);
  });
  return result;
}

/** The trade record a clip was made from. A sample's record is in the repo's records folder. */
export async function recordFile(id: string): Promise<string | null> {
  const own = await clipFile(id, 'record.json');
  if (own) return own;
  if (!validId(id)) return null;
  const sample = path.join(process.cwd(), 'records', `${id}.json`);
  return (await exists(sample)) ? sample : null;
}

/** Who signed a clip as its author, once they have. */
export interface AuthorRef {
  cluster: 'devnet' | 'mainnet-beta';
  signature: string;
  wallet: string;
  slot: number;
}

export async function getAuthor(id: string): Promise<AuthorRef | null> {
  return readJson<AuthorRef>(await clipFile(id, 'author.json'));
}

export async function getClip(id: string): Promise<ClipData | null> {
  return readJson<ClipData>(await clipFile(id, 'clip.json'));
}

export async function getStatus(id: string): Promise<ClipStatus | null> {
  const stored = await readJson<ClipStatus>(await clipFile(id, 'status.json'));
  if (stored) return stored;
  // A shipped sample has no status file: it is finished.
  const clip = await getClip(id);
  if (!clip) return null;
  const video = {
    portrait: (await clipFile(id, 'portrait.mp4')) ? 'ready' : 'failed',
    landscape: (await clipFile(id, 'landscape.mp4')) ? 'ready' : 'failed',
  } as Record<VideoFormat, VideoState>;
  return { id, stage: 'done', message: 'Ready', input: { address: clip.pool.address, minutes: 0 }, video, timings: {}, createdAt: 0, updatedAt: 0, sample: true };
}

async function writeStatus(id: string, text: string): Promise<void> {
  await mkdir(madeDir(id), { recursive: true });
  await writeAtomic(path.join(madeDir(id), 'status.json'), text);
  runsCache = null;
}

/** Save a status as it is at this moment. */
export function saveStatus(status: ClipStatus): Promise<void> {
  status.updatedAt = Math.floor(Date.now() / 1000);
  const text = JSON.stringify(status, null, 1) + '\n';
  return inTurn(status.id, () => writeStatus(status.id, text));
}

/**
 * Read a clip's saved status, change it and save it, as one step. Return false
 * from `change` to leave the status as it is. Gives back the status afterwards,
 * or null when the clip has none.
 */
export function updateStatus(id: string, change: (status: ClipStatus) => boolean | void): Promise<ClipStatus | null> {
  return inTurn(id, async () => {
    const status = await getStatus(id);
    if (!status) return null;
    if (change(status) === false) return status;
    delete status.sample;
    status.updatedAt = Math.floor(Date.now() / 1000);
    await writeStatus(id, JSON.stringify(status, null, 1) + '\n');
    return status;
  });
}

export async function saveFile(id: string, name: string, content: string | Buffer): Promise<string> {
  await mkdir(madeDir(id), { recursive: true });
  const file = path.join(madeDir(id), name);
  await writeAtomic(file, content);
  if (name === 'clip.json' && typeof content === 'string') {
    try {
      const clip = JSON.parse(content) as ClipData;
      // While the folders are still being read, the clip is held aside and added when the reading ends.
      const into = listing.entries ?? listing.late;
      into.set(id, { id, to: clip.window.to, sample: into.get(id)?.sample ?? false });
    } catch {
      // Not a clip the listing can show.
    }
  }
  return file;
}

/**
 * Save a file only if the clip has none of that name yet. The file is written
 * whole under another name and then given its name in one step that fails when
 * the name is taken, so of two writers arriving together exactly one wins.
 * Returns whether this call was the one that saved it.
 */
export async function saveFileOnce(id: string, name: string, content: string): Promise<boolean> {
  await mkdir(madeDir(id), { recursive: true });
  const file = path.join(madeDir(id), name);
  const partial = `${file}.${process.pid}.${++shared.count}.tmp`;
  await writeFile(partial, content);
  try {
    await link(partial, file);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  } finally {
    await unlink(partial).catch(() => {});
  }
}

/** Whether the data folder can be written to, and how many clips made on the site it holds. */
export interface Storage {
  writable: boolean;
  /** Folders of clips made from the form. Zero on a volume that was not mounted, or a new one. */
  clips: number;
  error?: string;
}

const STORAGE_KEEP_MS = 60_000;
let storageCache: { at: number; writable: boolean; error?: string } | null = null;

/**
 * Try the data folder by writing and deleting a small file. A folder that
 * worked is not tried again in this process; one that did not is tried again
 * after a minute. The clips are counted on every call.
 */
export async function checkStorage(): Promise<Storage> {
  if (!storageCache || (!storageCache.writable && Date.now() - storageCache.at >= STORAGE_KEEP_MS)) {
    const probe = path.join(DATA_DIR, `.write-check.${process.pid}.tmp`);
    try {
      await mkdir(DATA_DIR, { recursive: true });
      await writeFile(probe, 'ok\n');
      await unlink(probe);
      storageCache = { at: Date.now(), writable: true };
    } catch (err) {
      await unlink(probe).catch(() => {});
      storageCache = { at: Date.now(), writable: false, error: (err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.message : String(err)) };
    }
  }
  let clips = 0;
  try {
    clips = (await readdir(path.join(DATA_DIR, 'clips'))).filter((id) => madeAt(id) !== null).length;
  } catch {
    // No clips folder: none have been made here.
  }
  return { writable: storageCache.writable, clips, ...(storageCache.error ? { error: storageCache.error } : {}) };
}

/** What the listing keeps for each finished clip: enough to order them without opening their files again. */
interface Listed {
  id: string;
  to: number;
  sample: boolean;
}

// The folders are read once per process; clips made afterwards are added as they are saved.
const g = globalThis as unknown as {
  __oncommsListing?: { entries: Map<string, Listed> | null; loading: Promise<Map<string, Listed>> | null; late: Map<string, Listed> };
};
const listing = (g.__oncommsListing ??= { entries: null, loading: null, late: new Map() });

async function readListing(): Promise<Map<string, Listed>> {
  const entries = new Map<string, Listed>();
  for (const [root, sample] of [
    [path.join(DATA_DIR, 'clips'), false],
    [SAMPLES_DIR, true],
  ] as [string, boolean][]) {
    let ids: string[] = [];
    try {
      ids = await readdir(/*turbopackIgnore: true*/ root);
    } catch {
      continue;
    }
    ids = ids.filter((id) => validId(id) && !entries.has(id));
    for (let i = 0; i < ids.length; i += 16) {
      const batch = ids.slice(i, i + 16);
      const clips = await Promise.all(batch.map((id) => readJson<ClipData>(path.join(root, id, 'clip.json'))));
      clips.forEach((clip, n) => {
        if (clip?.window) entries.set(batch[n]!, { id: batch[n]!, to: clip.window.to, sample });
      });
    }
  }
  return entries;
}

async function listed(): Promise<Map<string, Listed>> {
  if (listing.entries) return listing.entries;
  listing.loading ??= readListing().then(
    (entries) => {
      for (const late of listing.late.values()) entries.set(late.id, { ...late, sample: entries.get(late.id)?.sample ?? false });
      listing.late.clear();
      listing.entries = entries;
      listing.loading = null;
      return entries;
    },
    (err) => {
      listing.loading = null;
      throw err;
    },
  );
  return listing.loading;
}

/** Finished clips, newest first: those made on the site and the samples. Opens only the files of the clips it returns. */
export async function listClips(limit = 12): Promise<ClipData[]> {
  const count = Math.min(50, Math.max(1, Math.floor(limit) || 12));
  const newest = [...(await listed()).values()].sort((a, b) => b.to - a.to).slice(0, count);
  const clips = await Promise.all(newest.map((e) => getClip(e.id)));
  return clips.filter((c): c is ClipData => c !== null);
}

/** Ids of the samples shipped with the repo. */
export async function sampleIds(): Promise<string[]> {
  return [...(await listed()).values()].filter((e) => e.sample).map((e) => e.id);
}

/**
 * The clip to show first on the home page: the one FEATURED_CLIP names, else
 * a shipped sample, else the newest clip. Clips made by visitors are never
 * picked unless the owner names one.
 */
export async function featuredClip(): Promise<ClipData | null> {
  const named = process.env.FEATURED_CLIP?.trim();
  if (named) {
    const clip = await getClip(named);
    if (clip) return clip;
  }
  const samples = [...(await listed()).values()].filter((e) => e.sample).sort((a, b) => b.to - a.to);
  const pick = samples.find((e) => e.id === FEATURED_SAMPLE) ?? samples[0];
  if (pick) {
    const clip = await getClip(pick.id);
    if (clip) return clip;
  }
  return (await listClips(1))[0] ?? null;
}

/** One clip made on this server, and how long its steps took. */
export interface Run {
  id: string;
  createdAt: number;
  /** Trades in the window. */
  trades: number | null;
  /** Seconds of work until the clip could be watched. */
  playableSeconds: number;
  /** Seconds of work until both MP4s were ready, when they were rendered. */
  mp4Seconds: number | null;
}

const RUNS_KEEP_MS = 15_000;
let runsCache: { at: number; limit: number; runs: Run[] } | null = null;

/**
 * Recent finished clips made from the form, newest first, with their recorded
 * timings. Reads from the newest clip backwards and stops when it has enough.
 */
export async function listRuns(limit = 10): Promise<Run[]> {
  const count = Math.min(50, Math.max(1, Math.floor(limit) || 10));
  if (runsCache && runsCache.limit >= count && Date.now() - runsCache.at < RUNS_KEEP_MS) return runsCache.runs.slice(0, count);
  let ids: string[] = [];
  try {
    ids = await readdir(path.join(DATA_DIR, 'clips'));
  } catch {
    return [];
  }
  // The id holds the time the clip was asked for, which a later render cannot change.
  const made = ids
    .map((id) => ({ id, at: madeAt(id) }))
    .filter((e): e is { id: string; at: number } => e.at !== null)
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
    .slice(0, count * 5 + 20);
  const runs: Run[] = [];
  for (const { id, at } of made) {
    if (runs.length >= count) break;
    const status = await readJson<ClipStatus>(path.join(madeDir(id), 'status.json'));
    const t = status?.timings;
    if (!status || status.stage !== 'done' || !t || t.recording === undefined || t.voicing === undefined) continue;
    const playable = (t.recording ?? 0) + (t.detecting ?? 0) + (t.writing ?? 0) + t.voicing + (t.reporting ?? 0);
    const rendered = t.render_portrait !== undefined && t.render_landscape !== undefined;
    const list = await readJson<{ events: { type: string; data: { trades?: number } }[] }>(path.join(madeDir(id), 'events.json'));
    runs.push({
      id,
      createdAt: at,
      trades: list?.events.find((e) => e.type === 'crowd')?.data.trades ?? null,
      playableSeconds: Math.round(playable * 10) / 10,
      mp4Seconds: rendered ? Math.round((playable + t.render_portrait! + t.render_landscape!) * 10) / 10 : null,
    });
  }
  runsCache = { at: Date.now(), limit: count, runs };
  return runs;
}
