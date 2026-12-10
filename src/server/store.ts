import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ClipData } from '../core/clip-types';

/** Clips made on the site live here. On Railway this is a mounted volume. */
export const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), 'data');
/** Sample clips shipped with the repo. */
const SAMPLES_DIR = path.join(process.cwd(), 'samples');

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
  /** Seconds each step took. */
  timings: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  /** True for a shipped sample that has no saved status yet. */
  sample?: boolean;
  /** Which version of the clip the video was rendered from. */
  renderedFor?: string;
}

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/i;

export function validId(id: string): boolean {
  return ID.test(id);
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

export async function saveStatus(status: ClipStatus): Promise<void> {
  await mkdir(madeDir(status.id), { recursive: true });
  status.updatedAt = Math.floor(Date.now() / 1000);
  await writeFile(path.join(madeDir(status.id), 'status.json'), JSON.stringify(status, null, 1) + '\n');
}

export async function saveFile(id: string, name: string, content: string | Buffer): Promise<string> {
  await mkdir(madeDir(id), { recursive: true });
  const file = path.join(madeDir(id), name);
  await writeFile(file, content);
  return file;
}

/** Finished clips, newest first: those made on the site, then the samples. */
export async function listClips(limit = 12): Promise<ClipData[]> {
  const out: ClipData[] = [];
  const seen = new Set<string>();
  for (const root of [path.join(DATA_DIR, 'clips'), SAMPLES_DIR]) {
    let ids: string[] = [];
    try {
      ids = await readdir(root);
    } catch {
      continue;
    }
    for (const id of ids) {
      if (seen.has(id) || !validId(id)) continue;
      const clip = await readJson<ClipData>(path.join(root, id, 'clip.json'));
      if (clip) {
        seen.add(id);
        out.push(clip);
      }
    }
  }
  return out.sort((a, b) => b.window.to - a.window.to).slice(0, limit);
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

/** Recent finished clips made from the form, newest first, with their recorded timings. */
export async function listRuns(limit = 10): Promise<Run[]> {
  let ids: string[] = [];
  try {
    ids = await readdir(path.join(DATA_DIR, 'clips'));
  } catch {
    return [];
  }
  const runs: Run[] = [];
  for (const id of ids) {
    if (!validId(id)) continue;
    const status = await readJson<ClipStatus>(path.join(madeDir(id), 'status.json'));
    const t = status?.timings;
    if (!status || status.stage !== 'done' || !t || t.recording === undefined || t.voicing === undefined) continue;
    const playable = (t.recording ?? 0) + (t.detecting ?? 0) + (t.writing ?? 0) + t.voicing + (t.reporting ?? 0);
    const rendered = status.video.portrait === 'ready' && status.video.landscape === 'ready';
    const list = await readJson<{ events: { type: string; data: { trades?: number } }[] }>(path.join(madeDir(id), 'events.json'));
    runs.push({
      id,
      createdAt: status.createdAt,
      trades: list?.events.find((e) => e.type === 'crowd')?.data.trades ?? null,
      playableSeconds: Math.round(playable * 10) / 10,
      mp4Seconds: rendered ? Math.round((playable + (t.render_portrait ?? 0) + (t.render_landscape ?? 0)) * 10) / 10 : null,
    });
  }
  return runs.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}
