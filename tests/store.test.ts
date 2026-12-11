import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClipStatus } from '../src/server/store';

let dir: string;

async function start() {
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__oncommsListing;
  process.env.DATA_DIR = dir;
  return import('../src/server/store');
}

const status = (id: string, more: Partial<ClipStatus> = {}): ClipStatus => ({
  id,
  stage: 'done',
  message: 'Ready',
  input: { address: 'x', minutes: 15 },
  video: { portrait: 'ready', landscape: 'ready' },
  timings: {},
  createdAt: 1,
  updatedAt: 1,
  ...more,
});

/** An id as the pipeline makes them, for a clip asked for at this time. */
const idAt = (ms: number, tail = 'abcd'): string => `m${ms.toString(36)}${tail}`;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'oncomms-store-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
});

describe('the data folder check', () => {
  it('says the folder can be written to, leaves nothing behind, and counts the clips made here', async () => {
    const store = await start();
    for (const id of [idAt(1_700_000_000_000), idAt(1_700_000_100_000), 'collapse-cat']) mkdirSync(path.join(dir, 'clips', id), { recursive: true });
    expect(await store.checkStorage()).toEqual({ writable: true, clips: 2 });
    expect(readdirSync(dir)).toEqual(['clips']);
  });

  it('says so when the folder cannot be written to', async () => {
    // A file where the data folder should be: nothing can be made inside it.
    writeFileSync(path.join(dir, 'not-a-folder'), '');
    vi.resetModules();
    process.env.DATA_DIR = path.join(dir, 'not-a-folder');
    const store = await import('../src/server/store');
    const result = await store.checkStorage();
    expect(result.writable).toBe(false);
    expect(result.clips).toBe(0);
    expect(result.error).toBeTypeOf('string');
  });
});

describe('the clip store', () => {
  it('uses ./data when DATA_DIR is empty', async () => {
    vi.resetModules();
    process.env.DATA_DIR = '';
    const store = await import('../src/server/store');
    expect(store.DATA_DIR).toBe(path.join(process.cwd(), 'data'));
  });

  it('writes a status in one piece and leaves no temporary file behind', async () => {
    const store = await start();
    await store.saveStatus(status('mtest1'));
    const folder = path.join(dir, 'clips', 'mtest1');
    expect(readdirSync(folder)).toEqual(['status.json']);
    expect(JSON.parse(readFileSync(path.join(folder, 'status.json'), 'utf8')).id).toBe('mtest1');
  });

  it('applies changes to one status one after another, losing none', async () => {
    const store = await start();
    await store.saveStatus(status('mtest2', { timings: { n: 0 } }));
    await Promise.all(
      Array.from({ length: 20 }, () =>
        store.updateStatus('mtest2', (s) => {
          s.timings.n = (s.timings.n ?? 0) + 1;
        }),
      ),
    );
    expect((await store.getStatus('mtest2'))?.timings.n).toBe(20);
  });

  it('saves statuses in the order they were asked for', async () => {
    const store = await start();
    const s = status('mtest3', { stage: 'queued' });
    const first = store.saveStatus(s);
    s.stage = 'recording';
    const second = store.saveStatus(s);
    await Promise.all([first, second]);
    expect((await store.getStatus('mtest3'))?.stage).toBe('recording');
  });

  it('leaves a status alone when the change says so', async () => {
    const store = await start();
    await store.saveStatus(status('mtest4'));
    const before = readFileSync(path.join(dir, 'clips', 'mtest4', 'status.json'), 'utf8');
    await store.updateStatus('mtest4', () => false);
    expect(readFileSync(path.join(dir, 'clips', 'mtest4', 'status.json'), 'utf8')).toBe(before);
    expect(await store.updateStatus('nothere', () => {})).toBeNull();
  });

  it('reads the time a clip was asked for from its id', async () => {
    const store = await start();
    expect(store.madeAt(idAt(1796942247000))).toBe(1796942247);
    expect(store.madeAt('collapse-cat')).toBeNull();
  });

  it('lists runs by when they were asked for, with the first render times only', async () => {
    const store = await start();
    const older = idAt(1796942247000);
    const newer = idAt(1796999383000);
    const timings = { recording: 5, detecting: 1, writing: 10, voicing: 8, reporting: 2, render_portrait: 50, render_landscape: 40 };
    // The older clip was rendered again later: its saved creation time is wrong and it has re-render times.
    await store.saveStatus(status(older, { createdAt: 1797014290, timings: { ...timings, rerender_portrait: 99, rerender_landscape: 99 } }));
    await store.saveStatus(status(newer, { createdAt: 1796999383, timings }));
    await store.saveStatus(status(idAt(1797000000000), { stage: 'failed', timings: {} }));
    const runs = await store.listRuns(10);
    expect(runs.map((r) => r.id)).toEqual([newer, older]);
    expect(runs[1]!.createdAt).toBe(1796942247);
    expect(runs[1]!.playableSeconds).toBe(26);
    expect(runs[1]!.mp4Seconds).toBe(116);
  });

  it('lists the newest clips and adds one saved later without reading the folders again', async () => {
    const store = await start();
    const clip = (id: string, to: number) => JSON.stringify({ id, window: { from: to - 900, to } });
    for (const [id, to] of [['mold1', 100], ['mold2', 300]] as [string, number][]) {
      mkdirSync(path.join(dir, 'clips', id), { recursive: true });
      writeFileSync(path.join(dir, 'clips', id, 'clip.json'), clip(id, to));
    }
    const mine = (list: { id: string }[]) => list.map((c) => c.id).filter((id) => id.startsWith('m'));
    expect(mine(await store.listClips(50))).toEqual(['mold2', 'mold1']);
    await store.saveFile('mnew', 'clip.json', clip('mnew', 200));
    expect(mine(await store.listClips(50))).toEqual(['mold2', 'mnew', 'mold1']);
  });

  it('features a shipped sample, not the newest clip a visitor made', async () => {
    const store = await start();
    await store.saveFile('mnew', 'clip.json', JSON.stringify({ id: 'mnew', window: { from: 0, to: 4102444800 } }));
    const featured = await store.featuredClip();
    expect(featured?.id).toBe('collapse-cat');
    expect((await store.listClips(1))[0]?.id).toBe('mnew');
  });
});
