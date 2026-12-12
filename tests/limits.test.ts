import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let dir: string;

/** Load the limits as a freshly started server would: nothing in memory, only the file. */
async function start(env: Record<string, string> = {}) {
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__oncommsCounters;
  process.env.DATA_DIR = dir;
  delete process.env.CLIPS_PER_DAY;
  delete process.env.CLIPS_PER_VISITOR_PER_DAY;
  Object.assign(process.env, env);
  return import('../src/server/limits');
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'oncomms-limits-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.DATA_DIR;
  delete process.env.CLIPS_PER_DAY;
  delete process.env.CLIPS_PER_VISITOR_PER_DAY;
});

describe('limits on new clips', () => {
  it('counts a try in the same step that checks it, so a burst cannot pass the visitor limit', async () => {
    const { reserve } = await start();
    const results = Array.from({ length: 10 }, () => reserve('1.2.3.4'));
    expect(results.filter((r) => 'key' in r)).toHaveLength(3);
    expect(results.filter((r) => 'reason' in r)).toHaveLength(7);
  });

  it('stops everyone at the daily total', async () => {
    const { reserve } = await start({ CLIPS_PER_DAY: '4' });
    const results = ['a', 'b', 'c', 'd', 'e'].map((who) => reserve(who));
    expect('reason' in results[3]!).toBe(false);
    expect(results[4]).toEqual({ reason: expect.stringContaining('as many new clips as it can today') });
  });

  it('gives a try back to the visitor and the day, or to the visitor alone', async () => {
    const { reserve, release } = await start({ CLIPS_PER_DAY: '2', CLIPS_PER_VISITOR_PER_DAY: '1' });
    const first = reserve('a');
    if (!('key' in first)) throw new Error('refused');
    expect('reason' in reserve('a')).toBe(true);
    release(first.key, 'both');
    const again = reserve('a');
    if (!('key' in again)) throw new Error('refused');
    // The visitor alone: the day's total stays used.
    release(again.key, 'visitor');
    expect('key' in reserve('a')).toBe(true);
    expect(reserve('b')).toEqual({ reason: expect.stringContaining('today') });
  });

  it('stops tries that are given back at a total for the whole site, whoever makes them', async () => {
    const { reserve, release } = await start({ CLIPS_PER_DAY: '2' });
    // Ten tries a day for the site (five times the two clips), each from a new visitor and each given back.
    for (let n = 0; n < 10; n++) {
      const held = reserve(`visitor ${n}`);
      if (!('key' in held)) throw new Error(`try ${n} was refused`);
      release(held.key, 'both');
    }
    expect(reserve('one more visitor')).toEqual({ reason: expect.stringContaining('as many new clips as it can today') });
    // A restart reads the same count back.
    const again = await start({ CLIPS_PER_DAY: '2' });
    expect('reason' in again.reserve('after a restart')).toBe(true);
  });

  it('does not let tries that were given back go on for ever', async () => {
    const { reserve, release } = await start({ CLIPS_PER_VISITOR_PER_DAY: '1' });
    let refused = 0;
    for (let i = 0; i < 8; i++) {
      const r = reserve('a');
      if ('key' in r) release(r.key, 'both');
      else refused++;
    }
    expect(refused).toBe(3);
  });

  it('keeps the counts and the recent matches across a restart, without storing the address', async () => {
    const before = await start({ CLIPS_PER_VISITOR_PER_DAY: '1' });
    expect('key' in before.reserve('9.8.7.6')).toBe(true);
    before.rememberClip('pool:15', 'mabc', 1000);
    expect(readFileSync(path.join(dir, 'limits.json'), 'utf8')).not.toContain('9.8.7.6');

    const after = await start({ CLIPS_PER_VISITOR_PER_DAY: '1' });
    expect('reason' in after.reserve('9.8.7.6')).toBe(true);
    expect(after.recentClip('pool:15', 1100)).toBe('mabc');
    expect(after.recentClip('pool:15', 1000 + 180)).toBeNull();
  });

  it('forgets a failed clip so the same match can be asked for again', async () => {
    const { rememberClip, recentClip, forgetClip } = await start();
    rememberClip('pool:15', 'mabc', 1000);
    forgetClip('mabc');
    expect(recentClip('pool:15', 1001)).toBeNull();
  });

  it('falls back to the defaults when a setting is empty or not a number', async () => {
    const { reserve } = await start({ CLIPS_PER_DAY: 'forty', CLIPS_PER_VISITOR_PER_DAY: '' });
    const results = Array.from({ length: 4 }, () => reserve('a'));
    expect(results.filter((r) => 'key' in r)).toHaveLength(3);
    expect(results[3]).toEqual({ reason: expect.stringContaining('3 new matches a day') });
  });
});
