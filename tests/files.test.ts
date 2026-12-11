import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveFile } from '../src/server/files';

let dir: string;
let file: string;
const get = (headers: Record<string, string> = {}) => serveFile(new Request('http://x/file', { headers }), file, 'video/mp4');

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'oncomms-files-'));
  file = path.join(dir, 'a.bin');
  writeFileSync(file, '0123456789');
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('serving a clip file', () => {
  it('sends the whole file with its length and validators, and asks browsers to check back', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('10');
    expect(res.headers.get('etag')).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    expect(res.headers.get('last-modified')).toBeTruthy();
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe('0123456789');
  });

  it('sends only the bytes of a range', async () => {
    const middle = await get({ range: 'bytes=2-5' });
    expect(middle.status).toBe(206);
    expect(middle.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(middle.headers.get('content-length')).toBe('4');
    expect(await middle.text()).toBe('2345');
    expect(await (await get({ range: 'bytes=7-' })).text()).toBe('789');
    expect(await (await get({ range: 'bytes=-3' })).text()).toBe('789');
    expect((await get({ range: 'bytes=20-' })).status).toBe(416);
  });

  it('answers 304 to a copy that is still current', async () => {
    const first = await get();
    await first.body?.cancel();
    const byTag = await get({ 'if-none-match': first.headers.get('etag')! });
    expect(byTag.status).toBe(304);
    expect(byTag.body).toBeNull();
    expect((await get({ 'if-modified-since': first.headers.get('last-modified')! })).status).toBe(304);
    const other = await get({ 'if-none-match': '"other"' });
    expect(other.status).toBe(200);
    await other.body?.cancel();
  });

  it('sends the whole file when a range is asked for against an older copy', async () => {
    const stale = await get({ range: 'bytes=2-5', 'if-range': '"older"' });
    expect(stale.status).toBe(200);
    expect(await stale.text()).toBe('0123456789');
    const etag = stale.headers.get('etag')!;
    const current = await get({ range: 'bytes=2-5', 'if-range': etag });
    expect(current.status).toBe(206);
    expect(await current.text()).toBe('2345');
  });
});
