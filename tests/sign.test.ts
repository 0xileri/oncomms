import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectedKey, keepClaim, readClaim, sentSignature } from '../src/app/claim';
import { authorMemo, memoFor, memoProblem, type ReportMemo } from '../src/core/report';
import type { ClipData } from '../src/core/clip-types';
import { allow, claimMatches, newClaim } from '../src/server/claims';

// The outside services are replaced: the pool lookup never answers, so a started clip stays "being made".
vi.mock('../src/core/coingecko', () => ({
  CoinGeckoError: class extends Error {},
  CoinGeckoClient: class {
    mode = 'coingecko-pro';
    get(): Promise<never> {
      return new Promise(() => {});
    }
  },
}));
vi.spyOn(console, 'error').mockImplementation(() => {});

const clip = { pool: { address: 'pool', name: 'A / B', dex: 'dex' }, hashes: { record: 'r', events: 'e' } } as ClipData;
const hashed = { ...clip, hashes: { ...clip.hashes, lines: 'l' } } as ClipData;
const window = { from: 1, to: 2 };

describe('the memo an author signs', () => {
  it('is the report’s memo marked as the author’s, and is accepted for that clip only', () => {
    const memo = authorMemo(memoFor(clip, window));
    expect(memo.signed).toBe('author');
    expect(memoProblem(memo, clip, 'author')).toBeNull();
    expect(memoProblem(memo, { ...clip, hashes: { record: 'other', events: 'e' } }, 'author')).not.toBeNull();
    expect(memoProblem(memo, { ...clip, hashes: { record: 'r', events: 'other' } }, 'author')).not.toBeNull();
    expect(memoProblem(memo, { ...clip, pool: { ...clip.pool, address: 'elsewhere' } }, 'author')).not.toBeNull();
  });

  it('refuses the site’s own report memo sent back as an author signature, and the reverse', () => {
    const report = memoFor(clip, window);
    expect(memoProblem(report, clip, 'author')).toContain('not marked');
    expect(memoProblem(report, clip, 'report')).toBeNull();
    expect(memoProblem(authorMemo(report), clip, 'report')).not.toBeNull();
  });

  it('holds a clip with a caption hash to it', () => {
    const memo = authorMemo(memoFor(hashed, window));
    expect(memoProblem(memo, hashed, 'author')).toBeNull();
    expect(memoProblem({ ...memo, lines: 'changed' }, hashed, 'author')).toContain('caption hash');
    expect(memoProblem(authorMemo(memoFor(clip, window)), hashed, 'author')).toContain('caption hash');
  });

  it('refuses a memo from another app', () => {
    expect(memoProblem({ ...memoFor(clip, window), app: 'other' } as unknown as ReportMemo, clip, 'report')).not.toBeNull();
  });

  it('keeps the memo text stable: same keys, same order, caption hash last', () => {
    expect(JSON.stringify(memoFor(clip, window))).toBe('{"app":"oncomms","v":1,"pool":"pool","from":1,"to":2,"record":"r","events":"e"}');
    expect(JSON.stringify(memoFor(hashed, window))).toBe('{"app":"oncomms","v":1,"pool":"pool","from":1,"to":2,"record":"r","events":"e","lines":"l"}');
  });
});

describe('the maker’s secret', () => {
  it('matches only its own hash', () => {
    const a = newClaim();
    const b = newClaim();
    expect(a.secret).not.toBe(b.secret);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(claimMatches(a.secret, a.hash)).toBe(true);
    expect(claimMatches(b.secret, a.hash)).toBe(false);
    expect(claimMatches(a.hash, a.hash)).toBe(false);
  });

  it('never matches a clip that has no stored hash, or a missing secret', () => {
    const a = newClaim();
    expect(claimMatches(a.secret, undefined)).toBe(false);
    expect(claimMatches(null, a.hash)).toBe(false);
    expect(claimMatches('', a.hash)).toBe(false);
    expect(claimMatches(undefined, undefined)).toBe(false);
  });
});

describe('the limit on signing calls', () => {
  it('lets a set number through per window, then refuses until the window has passed', () => {
    const key = `test:${Math.random()}`;
    expect([1, 2, 3, 4].map((n) => allow(key, 3, 1000, 10_000 + n))).toEqual([true, true, true, false]);
    expect(allow(key, 3, 1000, 10_900)).toBe(false);
    expect(allow(key, 3, 1000, 11_002)).toBe(true);
    expect(allow(`${key}:other`, 3, 1000, 10_005)).toBe(true);
  });
});

describe('the secret in the browser', () => {
  it('is still there for the first page view when the browser blocks storage', () => {
    // No localStorage here, as in a browser that blocks it: every storage call throws.
    expect(readClaim('mblocked')).toBeNull();
    keepClaim('mblocked', 'secret');
    expect(readClaim('mblocked')).toBe('secret');
    expect(readClaim('mother')).toBeNull();
    keepClaim('mother', undefined);
    expect(readClaim('mother')).toBeNull();
  });
});

describe('what browser wallets give back', () => {
  const key = { toString: () => 'WALLET' };

  it('reads the address from connect() (Phantom) or from the wallet itself (Solflare)', () => {
    expect(connectedKey({ publicKey: key }, {})).toBe('WALLET');
    expect(connectedKey(true, { publicKey: key })).toBe('WALLET');
    expect(connectedKey(undefined, { publicKey: key })).toBe('WALLET');
    expect(connectedKey(true, { publicKey: null })).toBeNull();
    expect(connectedKey(undefined, {})).toBeNull();
  });

  it('reads the signature from { signature } or from a bare string', () => {
    expect(sentSignature({ signature: 'SIG' })).toBe('SIG');
    expect(sentSignature('SIG')).toBe('SIG');
    expect(sentSignature({})).toBeNull();
    expect(sentSignature(undefined)).toBeNull();
  });
});

describe('who may sign a clip', () => {
  let dir: string;

  async function start() {
    vi.resetModules();
    for (const name of ['__oncommsQueues', '__oncommsCounters', '__oncommsListing', '__oncommsSigning', '__oncommsCalls']) delete (globalThis as Record<string, unknown>)[name];
    process.env.DATA_DIR = dir;
    return {
      pipeline: await import('../src/server/pipeline'),
      store: await import('../src/server/store'),
      claims: await import('../src/server/claims'),
      sign: await import('../src/app/api/clips/[id]/sign/route'),
      author: await import('../src/app/api/clips/[id]/author/route'),
      status: await import('../src/app/api/clips/[id]/status/route'),
    };
  }

  /** A finished clip on disk, with a report, as the site would have saved it. */
  function made(id: string, claimHash?: string): void {
    const folder = path.join(dir, 'clips', id);
    mkdirSync(folder, { recursive: true });
    const report = { cluster: 'mainnet-beta', signature: 's'.repeat(88), wallet: 'w', slot: 1 };
    writeFileSync(path.join(folder, 'clip.json'), JSON.stringify({ ...clip, id, durationSeconds: 30, window: { from: 0, to: 900 }, lines: [], report }));
    const status = { id, stage: 'done', message: 'Ready', input: { address: 'x', minutes: 15 }, video: { portrait: 'ready', landscape: 'ready' }, timings: {}, createdAt: 1, updatedAt: 1 };
    writeFileSync(path.join(folder, 'status.json'), JSON.stringify(claimHash ? { ...status, claim: claimHash } : status));
  }

  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const WALLET = 'E3PsBDn26EYavoxU72EdrF68tqM6kUsdrJ4cFmjzHmnZ';
  const SIGNATURE = '5'.repeat(88);
  const post = (id: string, body: unknown): Request => new Request(`http://site/api/clips/${id}/sign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'oncomms-sign-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
  });

  it('hands a new clip’s secret out once, keeps only its hash, and never sends the hash out', async () => {
    const { pipeline, claims, status } = await start();
    const called = await pipeline.callTheMatch('So1ana'.repeat(6) + 'A', 15, 'someone');
    if (!('id' in called)) throw new Error('refused');
    expect(called.claim).toBeTruthy();
    const saved = JSON.parse(readFileSync(path.join(dir, 'clips', called.id, 'status.json'), 'utf8')) as { claim?: string };
    expect(saved.claim).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(saved)).not.toContain(called.claim!);
    expect(claims.claimMatches(called.claim, saved.claim)).toBe(true);

    // The same match asked for again gets the same clip, without its secret.
    const again = await pipeline.callTheMatch('So1ana'.repeat(6) + 'A', 15, 'someone else');
    expect(again).toMatchObject({ id: called.id, reused: true });
    expect('claim' in again && again.claim).toBeFalsy();

    const shown = (await (await status.GET(new Request('http://site/'), params(called.id))).json()) as Record<string, unknown>;
    expect(shown.id).toBe(called.id);
    expect(shown).not.toHaveProperty('claim');
    expect(shown).not.toHaveProperty('visitor');
  });

  it('offers signing only for a clip that has a stored secret', async () => {
    const { sign, claims } = await start();
    made('mwithclaim', claims.newClaim().hash);
    made('mold');
    const signable = async (id: string): Promise<unknown> => ((await (await sign.GET(new Request(`http://site/api/clips/${id}/sign`), params(id))).json()) as { signable?: boolean }).signable;
    expect(await signable('mwithclaim')).toBe(true);
    expect(await signable('mold')).toBe(false);
    // A shipped sample, read from the repo's samples folder.
    expect(await signable('collapse-cat')).toBe(false);
  });

  it('refuses both sign calls without the secret, before anything is read from Solana', async () => {
    const { sign, claims } = await start();
    const claim = claims.newClaim();
    made('mclip', claim.hash);
    made('mold');
    const get = (id: string, secret?: string) => sign.GET(new Request(`http://site/api/clips/${id}/sign?wallet=${WALLET}`, { headers: secret ? { 'x-clip-claim': secret } : {} }), params(id));

    expect((await get('mclip')).status).toBe(403);
    expect((await get('mclip', claims.newClaim().secret)).status).toBe(403);
    expect((await get('mold', claim.secret)).status).toBe(403);
    expect((await get('collapse-cat', claim.secret)).status).toBe(403);

    expect((await sign.POST(post('mclip', { signature: SIGNATURE }), params('mclip'))).status).toBe(403);
    expect((await sign.POST(post('mclip', { signature: SIGNATURE, claim: 'x'.repeat(32) }), params('mclip'))).status).toBe(403);
    expect((await sign.POST(post('mold', { signature: SIGNATURE, claim: claim.secret }), params('mold'))).status).toBe(403);
    expect((await sign.POST(post('collapse-cat', { signature: SIGNATURE, claim: claim.secret }), params('collapse-cat'))).status).toBe(403);
    // With the secret the request gets as far as its own content.
    expect((await sign.POST(post('mclip', { signature: 'short', claim: claim.secret }), params('mclip'))).status).toBe(400);
  });

  it('keeps an existing "called by" as it is, and shows it to everyone', async () => {
    const { sign, author } = await start();
    made('mold');
    const kept = { cluster: 'mainnet-beta', signature: 'a', wallet: 'first', slot: 1 };
    writeFileSync(path.join(dir, 'clips', 'mold', 'author.json'), JSON.stringify(kept));
    expect(await (await sign.GET(new Request('http://site/api/clips/mold/sign'), params('mold'))).json()).toEqual({ author: kept, signable: false });
    expect(await (await sign.POST(post('mold', { signature: SIGNATURE }), params('mold'))).json()).toEqual({ author: kept });
    expect(await (await author.GET(new Request('http://site/'), params('mold'))).json()).toEqual({ author: kept });
  });

  it('answers 404 for the author of a clip that does not exist', async () => {
    const { author } = await start();
    const res = await author.GET(new Request('http://site/'), params('nope-nope'));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'No such clip.' });
  });

  it('saves the first author only: a second write does not replace it', async () => {
    const { store } = await start();
    const results = await Promise.all(['one', 'two', 'three'].map((who) => store.saveFileOnce('mclip', 'author.json', JSON.stringify({ wallet: who }))));
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = ['one', 'two', 'three'][results.indexOf(true)];
    expect(JSON.parse(readFileSync(path.join(dir, 'clips', 'mclip', 'author.json'), 'utf8'))).toEqual({ wallet: winner });
    expect(await store.saveFileOnce('mclip', 'author.json', '{}')).toBe(false);
  });
});
