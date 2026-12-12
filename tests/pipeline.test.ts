import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClipStatus } from '../src/server/store';

// What a test may change about the replaced services and the store.
const hooks = vi.hoisted(() => ({
  /** The pool lookup of each clip started, by its address: a test can make one fail to end that clip. */
  lookups: new Map<string, (err: Error) => void>(),
  /** The real store for the current data folder. */
  real: null as unknown,
  loadWallet: (): unknown => null,
  /** Stands in for saving a status when it gives back a promise. */
  saveStatus: null as null | ((status: { id: string; stage: string }) => Promise<void> | undefined),
  /** Makes every change to a saved status fail after the change was worked out, as a full disk would. */
  updatesFail: false,
}));

// The outside services are replaced: the pool lookup never answers, so a started clip stays "being made".
vi.mock('../src/core/coingecko', () => ({
  CoinGeckoError: class extends Error {},
  CoinGeckoClient: class {
    get(path: string): Promise<never> {
      return new Promise((_, reject) => hooks.lookups.set(path.split('/').pop()!, reject));
    }
  },
}));
// The store is the real one, loaded anew by start() for each data folder; only saving a status can be made to fail.
vi.mock('../src/server/store', async (original) => {
  type Store = typeof import('../src/server/store');
  const real = (): Store => hooks.real as Store;
  const mock: Record<string, unknown> = {};
  for (const name of Object.keys(await original<Store>())) if (name !== 'saveStatus' && name !== 'updateStatus') Object.defineProperty(mock, name, { enumerable: true, get: () => (real() as Record<string, unknown>)[name] });
  Object.defineProperty(mock, 'saveStatus', { enumerable: true, value: (status: ClipStatus) => hooks.saveStatus?.(status) ?? real().saveStatus(status) });
  Object.defineProperty(mock, 'updateStatus', {
    enumerable: true,
    value: (id: string, change: (status: ClipStatus) => boolean | void) =>
      real().updateStatus(id, (status) => {
        const changed = change(status);
        if (hooks.updatesFail && changed !== false) throw new Error('ENOSPC: no space left on device');
        return changed;
      }),
  });
  return mock;
});
vi.mock('../src/core/script', () => ({ writeScript: vi.fn() }));
vi.mock('../src/core/record', () => ({ buildRecord: vi.fn() }));
vi.mock('../src/core/report', () => ({ loadWallet: () => hooks.loadWallet(), memoFor: vi.fn(), rpcUrl: () => '', writeReport: vi.fn(), cluster: () => 'devnet', readReport: vi.fn() }));
vi.mock('../src/server/reports', () => ({ findReport: vi.fn(), warnIfWalletLow: vi.fn() }));

const renderClip = vi.fn(async (_clip: unknown, _format: string): Promise<string> => '');
vi.mock('../src/server/render', () => ({ canRender: async () => true, renderClip: (clip: unknown, format: string) => renderClip(clip, format) }));

// Clips left "being made" by one test report a failure when its folder is removed; that is not what is tested here.
vi.spyOn(console, 'error').mockImplementation(() => {});

let dir: string;

async function start(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const key of ['__oncommsQueues', '__oncommsCounters', '__oncommsListing']) delete (globalThis as Record<string, unknown>)[key];
  process.env.DATA_DIR = dir;
  Object.assign(process.env, env);
  hooks.real = await vi.importActual('../src/server/store');
  return { pipeline: await import('../src/server/pipeline'), store: await import('../src/server/store') };
}

// A clip left being made by an earlier test reaches its lookup later, under its own address. A test that ends
// a lookup by address therefore uses addresses no other test uses (15 and up), or it could end the wrong clip.
const address = (n: number): string => 'So1ana'.repeat(6) + 'ABCDEFGHJKLMNPQRSTUV'[n];

const CLIP = { id: 'mclip', hashes: { record: 'r', events: 'e' }, durationSeconds: 30, window: { from: 0, to: 900 }, crowd: true, report: { signature: 's' } };
const CURRENT = 'e:30:crowd:look3';

function made(more: Partial<ClipStatus>): void {
  const folder = path.join(dir, 'clips', 'mclip');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'clip.json'), JSON.stringify(CLIP));
  const status: ClipStatus = {
    id: 'mclip',
    stage: 'done',
    message: 'Ready',
    input: { address: 'x', minutes: 15 },
    video: { portrait: 'ready', landscape: 'ready' },
    timings: { render_portrait: 50, render_landscape: 40 },
    createdAt: 1000,
    updatedAt: 1000,
    ...more,
  };
  writeFileSync(path.join(folder, 'status.json'), JSON.stringify(status));
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'oncomms-pipeline-'));
  renderClip.mockReset();
  renderClip.mockResolvedValue('');
  hooks.lookups.clear();
  hooks.loadWallet = () => null;
  hooks.saveStatus = null;
  hooks.updatesFail = false;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const key of ['DATA_DIR', 'CLIPS_PER_DAY', 'CLIPS_PER_VISITOR_PER_DAY', 'ONCOMMS_WALLET_SECRET']) delete process.env[key];
  vi.useRealTimers();
});

/** The saved counters: how many clips are counted for the day and for each visitor. */
function counted(): { total: number; byVisitor: Record<string, number> } {
  return JSON.parse(readFileSync(path.join(dir, 'limits.json'), 'utf8')) as { total: number; byVisitor: Record<string, number> };
}

describe('asking for a clip', () => {
  it('makes one clip when the same match is asked for many times at once', async () => {
    const { pipeline } = await start();
    const results = await Promise.all(Array.from({ length: 8 }, () => pipeline.callTheMatch(address(1), 15, '1.1.1.1')));
    const ids = new Set(results.map((r) => ('id' in r ? r.id : 'refused')));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => 'id' in r && !r.reused)).toHaveLength(1);
  });

  it('holds a burst of different matches from one visitor to the visitor limit', async () => {
    const { pipeline } = await start();
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => pipeline.callTheMatch(address(n), 15, '1.1.1.1')));
    expect(results.filter((r) => 'id' in r)).toHaveLength(3);
    expect(results.filter((r) => 'refused' in r && r.code === 429)).toHaveLength(3);
  });

  it('holds a burst from many visitors to the daily total', async () => {
    const { pipeline } = await start({ CLIPS_PER_DAY: '4' });
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => pipeline.callTheMatch(address(n), 15, `v${n}`)));
    expect(results.filter((r) => 'id' in r)).toHaveLength(4);
  });

  it('refuses new clips while the queue is full, without counting those tries', async () => {
    const { pipeline } = await start();
    const results = await Promise.all(Array.from({ length: 12 }, (_, n) => pipeline.callTheMatch(address(n), 15, 'one visitor')));
    // The visitor limit of three is reached first; the other nine are refused for that or for the queue.
    expect(results.filter((r) => 'id' in r)).toHaveLength(3);
    const many = await start({ CLIPS_PER_VISITOR_PER_DAY: '50' });
    const burst = await Promise.all(Array.from({ length: 12 }, (_, n) => many.pipeline.callTheMatch(address(n + 3), 15, 'another visitor')));
    expect(burst.filter((r) => 'id' in r)).toHaveLength(6);
    expect(burst.filter((r) => 'refused' in r && /waiting/.test(r.refused))).toHaveLength(6);
  });

  it('tells a waiting clip how many are ahead of it, as of now', async () => {
    const { pipeline } = await start();
    const results = await Promise.all([0, 1, 2].map((n) => pipeline.callTheMatch(address(n), 15, `v${n}`)));
    const ids = results.map((r) => ('id' in r ? r.id : ''));
    expect((await pipeline.currentStatus(ids[1]!))?.message).toBe('Waiting for 1 match ahead of this one');
    expect((await pipeline.currentStatus(ids[2]!))?.message).toBe('Waiting for 2 matches ahead of this one');
  });
});

describe('a clip whose status cannot be saved', () => {
  it('gives the try back once when its turn began while the first save was failing', async () => {
    const { pipeline } = await start();
    const first = await pipeline.callTheMatch(address(15), 15, 'v');
    expect('id' in first).toBe(true);
    await vi.waitFor(() => expect(hooks.lookups.has(address(15))).toBe(true), { timeout: 5000 });

    // The second clip's first save hangs, then fails; the save its own turn makes fails too.
    let failSave!: (err: Error) => void;
    let saves = 0;
    let secondId = '';
    hooks.saveStatus = (status) => {
      if (status.id === (first as { id: string }).id) return undefined;
      if (!secondId) secondId = status.id;
      if (status.id !== secondId) return undefined;
      saves++;
      if (saves === 1) return new Promise<void>((_, reject) => (failSave = reject));
      return status.stage === 'failed' ? undefined : Promise.reject(new Error('ENOSPC'));
    };
    const second = pipeline.callTheMatch(address(16), 15, 'v');
    // A third clip from the same visitor is counted and stays counted.
    const third = await pipeline.callTheMatch(address(17), 15, 'v');
    expect('id' in third).toBe(true);
    expect(counted().total).toBe(3);

    // The first clip ends, so the second one's turn begins while its first save is still out.
    hooks.lookups.get(address(15))!(new Error('the lookup failed'));
    await vi.waitFor(() => expect(saves).toBeGreaterThanOrEqual(2), { timeout: 5000 });
    failSave(new Error('ENOSPC'));
    expect(await second).toMatchObject({ code: 503 });

    // The third clip's turn comes: the first two are over. Only it is still counted.
    await vi.waitFor(() => expect(hooks.lookups.has(address(17))).toBe(true), { timeout: 3000 });
    expect(counted().total).toBe(1);
    expect(Object.values(counted().byVisitor)).toEqual([1]);
  });

  it('does not make a clip whose caller was told it could not be saved', async () => {
    const { pipeline, store } = await start();
    const first = (await pipeline.callTheMatch(address(18), 15, 'v')) as { id: string };
    await vi.waitFor(() => expect(hooks.lookups.has(address(18))).toBe(true), { timeout: 5000 });
    let failSave!: (err: Error) => void;
    let saves = 0;
    let secondId = '';
    hooks.saveStatus = (status) => {
      if (status.id === first.id) return undefined;
      secondId ||= status.id;
      // Only the save made for the caller fails; the disk works again when the clip's turn saves.
      if (++saves === 1) return new Promise<void>((_, reject) => (failSave = reject));
      // Saves of one clip happen in order, so the caller's save has failed by the time the turn's save is written.
      if (saves === 2) failSave(new Error('ENOSPC'));
      return undefined;
    };
    const second = pipeline.callTheMatch(address(19), 15, 'v');
    await vi.waitFor(() => expect(saves).toBe(1), { timeout: 5000 });
    hooks.lookups.get(address(18))!(new Error('the lookup failed'));
    expect(await second).toMatchObject({ code: 503 });

    await vi.waitFor(async () => expect((await store.getStatus(secondId))?.stage).toBe('failed'), { timeout: 3000 });
    // Its lookup was never started, and nothing is counted for it.
    expect(hooks.lookups.has(address(19))).toBe(false);
    expect(counted().total).toBe(0);
  });

  it('gives a cut-off clip\'s try back once, and only when the status was saved', async () => {
    const day = new Date().toISOString().slice(0, 10);
    writeFileSync(path.join(dir, 'limits.json'), JSON.stringify({ day, total: 2, byVisitor: { key: 2 }, starts: { key: 2 }, recent: {} }));
    const lost = path.join(dir, 'clips', 'mlost');
    mkdirSync(lost, { recursive: true });
    writeFileSync(path.join(lost, 'status.json'), JSON.stringify({ id: 'mlost', stage: 'voicing', message: 'Recording the voice', input: { address: 'x', minutes: 15 }, video: { portrait: 'pending', landscape: 'pending' }, timings: {}, createdAt: 1, updatedAt: 1, visitor: 'key' }));
    const { pipeline } = await start();

    hooks.updatesFail = true;
    for (let look = 0; look < 3; look++) await expect(pipeline.currentStatus('mlost')).rejects.toThrow('ENOSPC');
    // Nothing was saved yet, so nothing was written to the counters either.
    expect(counted().byVisitor.key).toBe(2);

    hooks.updatesFail = false;
    for (let look = 0; look < 3; look++) expect((await pipeline.currentStatus('mlost'))?.stage).toBe('failed');
    expect(counted().byVisitor.key).toBe(1);
    expect(counted().total).toBe(2);
  });
});

describe('a match report that is owed', () => {
  it('counts a try that fails before anything is sent, and stops after four', async () => {
    made({});
    writeFileSync(path.join(dir, 'clips', 'mclip', 'clip.json'), JSON.stringify({ ...CLIP, report: undefined }));
    hooks.loadWallet = () => {
      throw new Error('Non-base58 character');
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    const { pipeline, store } = await start({ ONCOMMS_WALLET_SECRET: 'not a secret key' });
    for (let look = 1; look <= 7; look++) {
      await pipeline.currentStatus('mclip');
      const want = Math.min(look, 4);
      await vi.waitFor(async () => expect((await store.getStatus('mclip'))?.matchReport).toMatchObject({ attempts: want, state: want === 4 ? 'failed' : 'retrying' }), { timeout: 3000 });
      // Let the try end before the next look, which comes after the wait between tries: a look during a try starts nothing,
      // and the end of a try sets the time the next wait is counted from.
      const queues = (globalThis as unknown as { __oncommsQueues: { reports: Set<string> } }).__oncommsQueues;
      await vi.waitFor(() => expect(queues.reports.has('mclip')).toBe(false), { timeout: 3000 });
      vi.setSystemTime(Date.now() + 100_000);
    }
    expect((await store.getStatus('mclip'))?.matchReport).toMatchObject({ attempts: 4, state: 'failed' });
  });
});

describe('a video that is out of date', () => {
  const settled = async (store: Awaited<ReturnType<typeof start>>['store'], pipeline: Awaited<ReturnType<typeof start>>['pipeline']) => {
    await vi.waitFor(() => expect(pipeline.queueLengths().renders).toBe(0), { timeout: 3000 });
    return (await store.getStatus('mclip'))!;
  };

  it('is rendered once however many requests arrive, keeps its files on offer, and keeps the first timings', async () => {
    made({ renderedFor: 'e:30:crowd' });
    const { pipeline, store } = await start();
    const seen = await Promise.all([pipeline.currentStatus('mclip'), pipeline.currentStatus('mclip'), pipeline.currentStatus('mclip')]);
    for (const s of seen) {
      expect(s?.stage).toBe('done');
      expect(s?.video).toEqual({ portrait: 'ready', landscape: 'ready' });
    }
    const after = await settled(store, pipeline);
    expect(renderClip).toHaveBeenCalledTimes(2);
    expect(after.renderedFor).toBe(CURRENT);
    expect(after.createdAt).toBe(1000);
    expect(after.timings.render_portrait).toBe(50);
    expect(after.timings.render_landscape).toBe(40);
    expect(after.timings.rerender_portrait).toBeTypeOf('number');

    // Up to date now: another look starts nothing.
    await pipeline.currentStatus('mclip');
    await settled(store, pipeline);
    expect(renderClip).toHaveBeenCalledTimes(2);
  });

  it('renders only the format that is missing', async () => {
    made({ renderedFor: CURRENT, video: { portrait: 'ready', landscape: 'failed' } });
    const { pipeline, store } = await start();
    expect((await pipeline.currentStatus('mclip'))?.video).toEqual({ portrait: 'ready', landscape: 'pending' });
    const after = await settled(store, pipeline);
    expect(renderClip.mock.calls.map((c) => c[1])).toEqual(['landscape']);
    expect(after.video).toEqual({ portrait: 'ready', landscape: 'ready' });
  });

  it('stops after two failed tries instead of rendering on every visit', async () => {
    made({ renderedFor: 'e:30:crowd', video: { portrait: 'failed', landscape: 'failed' } });
    renderClip.mockRejectedValue(new Error('out of memory'));
    const { pipeline, store } = await start();
    for (let visit = 0; visit < 5; visit++) {
      await pipeline.currentStatus('mclip');
      await settled(store, pipeline);
    }
    expect(renderClip).toHaveBeenCalledTimes(4);
    const after = (await pipeline.currentStatus('mclip'))!;
    expect(after.video).toEqual({ portrait: 'failed', landscape: 'failed' });
    expect(after.renderAttempts).toBe(2);
    expect(after.renderFailures).toBe(2);
    expect(pipeline.lastRender()).toMatchObject({ ok: false });
  });

  it('does not count renders that restarts cut off as failures, but stops a render that never ends well', async () => {
    // Two starts that a redeploy cut off: counted as started, never as failed.
    made({ renderedFor: 'e:30:crowd:look2', renderTarget: CURRENT, renderAttempts: 2 });
    const { pipeline, store } = await start();
    await pipeline.currentStatus('mclip');
    const after = await settled(store, pipeline);
    expect(renderClip).toHaveBeenCalledTimes(2);
    expect(after.renderedFor).toBe(CURRENT);
    expect(after.renderAttempts).toBe(3);
    expect(after.renderFailures ?? 0).toBe(0);

    // Five starts with none finished: the render takes the server down each time, so it is left alone.
    made({ renderedFor: 'e:30:crowd:look2', renderTarget: CURRENT, renderAttempts: 5 });
    renderClip.mockClear();
    const again = await start();
    const left = (await again.pipeline.currentStatus('mclip'))!;
    await settled(again.store, again.pipeline);
    expect(renderClip).not.toHaveBeenCalled();
    expect(left.video).toEqual({ portrait: 'ready', landscape: 'ready' });
  });

  it('finishes the first video of a clip whose render a restart cut off, and gives up a clip that never got made', async () => {
    made({ stage: 'rendering', message: 'Rendering the video', video: { portrait: 'pending', landscape: 'pending' }, timings: {} });
    const lost = path.join(dir, 'clips', 'mlost');
    mkdirSync(lost, { recursive: true });
    writeFileSync(path.join(lost, 'status.json'), JSON.stringify({ id: 'mlost', stage: 'voicing', message: 'Recording the voice', input: { address: 'x', minutes: 15 }, video: { portrait: 'pending', landscape: 'pending' }, timings: {}, createdAt: 1, updatedAt: 1 }));
    const { pipeline, store } = await start();
    await pipeline.currentStatus('mclip');
    const after = await settled(store, pipeline);
    expect(after.stage).toBe('done');
    expect(after.message).toBe('Ready');
    expect(after.timings.render_portrait).toBeTypeOf('number');

    const gone = (await pipeline.currentStatus('mlost'))!;
    expect(gone.stage).toBe('failed');
    expect(gone.video).toEqual({ portrait: 'failed', landscape: 'failed' });
  });
});
