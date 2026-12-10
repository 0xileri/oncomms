import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ClipData } from '../core/clip-types';

const DIR = path.join(process.cwd(), 'clips');

export async function listClips(): Promise<ClipData[]> {
  let files: string[];
  try {
    files = (await readdir(DIR)).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  const clips = await Promise.all(files.map((f) => readFile(path.join(DIR, f), 'utf8').then((t) => JSON.parse(t) as ClipData)));
  return clips.sort((a, b) => b.window.to - a.window.to);
}

export async function getClip(id: string): Promise<ClipData | null> {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) return null;
  try {
    return JSON.parse(await readFile(path.join(DIR, `${id}.json`), 'utf8')) as ClipData;
  } catch {
    return null;
  }
}
