import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SENT_LOST_AFTER_MS, forgetSent, keepSent, readSent, sentIsLost, signAnswer } from '../src/app/claim';
import { REPORT_GRACE_CHECKS, REPO_URL, opensClip, repoLink, siteUrl, toggleSound } from '../src/app/site';

describe("the site's address", () => {
  const fallback = 'https://oncomms.up.railway.app';

  it('is SITE_URL, then the Railway domain, then the default', () => {
    expect(siteUrl({ SITE_URL: 'https://oncomms.xyz/', RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' })).toBe('https://oncomms.xyz');
    expect(siteUrl({ RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' })).toBe('https://x.up.railway.app');
    expect(siteUrl({})).toBe(fallback);
  });

  it('adds https:// to a value written without it', () => {
    expect(siteUrl({ SITE_URL: 'oncomms.xyz' })).toBe('https://oncomms.xyz');
    expect(siteUrl({ SITE_URL: ' http://localhost:3000 ' })).toBe('http://localhost:3000');
  });

  it('passes over an empty or broken value, so the pages still load', () => {
    expect(siteUrl({ SITE_URL: '' })).toBe(fallback);
    expect(siteUrl({ SITE_URL: '   ', RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' })).toBe('https://x.up.railway.app');
    expect(siteUrl({ SITE_URL: 'https://' })).toBe(fallback);
    expect(siteUrl({ SITE_URL: 'not an address' })).toBe(fallback);
    for (const value of ['', 'oncomms.xyz', 'https://', 'a b', '://', 'https://oncomms.xyz//']) expect(() => new URL(siteUrl({ SITE_URL: value }))).not.toThrow();
  });
});

describe('the link to the source code', () => {
  it('is left out until the repository is said to be public', () => {
    expect(repoLink({})).toBeNull();
    expect(repoLink({ REPO_PUBLIC: '' })).toBeNull();
    expect(repoLink({ REPO_PUBLIC: '0' })).toBeNull();
    expect(repoLink({ REPO_PUBLIC: '1' })).toBe(REPO_URL);
    expect(repoLink({ REPO_PUBLIC: ' true ' })).toBe(REPO_URL);
  });

  it('is not written into a page any other way', () => {
    for (const file of ['src/app/Chrome.tsx', 'src/app/clip/[id]/ClipView.tsx']) expect(readFileSync(file, 'utf8')).not.toMatch(/REPO_URL|github\.com/);
  });
});

describe('when the page of a clip being made opens the clip', () => {
  it('waits for the match report, which lands a moment after the clip can be played', () => {
    expect(opensClip('voicing', 0)).toBe(false);
    expect(opensClip('reporting', 1)).toBe(false);
    expect(opensClip('rendering', 1)).toBe(true);
    expect(opensClip('done', 0)).toBe(true);
  });

  it('does not wait long: a slow report is loaded by the clip page itself', () => {
    expect(opensClip('reporting', REPORT_GRACE_CHECKS)).toBe(true);
    expect(REPORT_GRACE_CHECKS).toBeLessThanOrEqual(5);
  });

  it('never opens a failed clip', () => {
    expect(opensClip('failed', 99)).toBe(false);
  });
});

describe('the sound button', () => {
  const player = (muted: boolean, volume: number) => {
    const p = {
      muted,
      volume,
      // The video player counts as muted at volume 0, and its unmute() leaves the volume alone.
      isMuted: () => p.muted || p.volume === 0,
      mute: () => void (p.muted = true),
      unmute: () => void (p.muted = false),
      getVolume: () => p.volume,
      setVolume: (v: number) => void (p.volume = v),
    };
    return p;
  };

  it('turns sound off and on', () => {
    const p = player(false, 1);
    toggleSound(p);
    expect(p.isMuted()).toBe(true);
    toggleSound(p);
    expect(p.isMuted()).toBe(false);
    expect(p.volume).toBe(1);
  });

  it('brings sound back when the stored volume is 0', () => {
    const p = player(false, 0);
    expect(p.isMuted()).toBe(true);
    toggleSound(p);
    expect(p.isMuted()).toBe(false);
    expect(p.volume).toBe(1);
  });

  it('keeps a volume that is not 0', () => {
    const p = player(true, 0.4);
    toggleSound(p);
    expect(p.volume).toBe(0.4);
  });
});

describe('a signing transaction this browser already sent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the answers of the sign route', () => {
    expect(signAnswer(200, { author: { wallet: 'w' } })).toBe('signed');
    expect(signAnswer(202, { pending: true })).toBe('pending');
    expect(signAnswer(400, { error: 'That transaction failed on Solana, so nothing was signed.' })).toBe('refused');
    expect(signAnswer(403, { error: 'Only the browser that made this clip can sign it.' })).toBe('refused');
  });

  it('takes a busy server, a slow Solana, a page that is not JSON and no answer as "ask again", not as a refusal', () => {
    expect(signAnswer(429, { error: 'Too many signing requests right now.' })).toBe('busy');
    expect(signAnswer(502, { error: 'Solana did not answer.' })).toBe('busy');
    expect(signAnswer(502, null)).toBe('busy');
    expect(signAnswer(503, null)).toBe('busy');
    expect(signAnswer(200, null)).toBe('busy');
    expect(signAnswer(0, null)).toBe('busy');
  });

  it('is kept after a check that got no usable answer, however old it is', () => {
    expect(sentIsLost('busy', 0, Date.now())).toBe(false);
    expect(sentIsLost('busy', 1000, 1000 + SENT_LOST_AFTER_MS * 10)).toBe(false);
  });

  it('is kept while Solana could still show it, and given up only long after it was sent', () => {
    const sentAt = 1_700_000_000_000;
    expect(sentIsLost('pending', sentAt, sentAt + 40_000)).toBe(false);
    expect(sentIsLost('pending', sentAt, sentAt + SENT_LOST_AFTER_MS)).toBe(false);
    expect(sentIsLost('pending', sentAt, sentAt + SENT_LOST_AFTER_MS + 1)).toBe(true);
    // A blockhash is good for about 90 seconds; the wait is well past that.
    expect(SENT_LOST_AFTER_MS).toBeGreaterThanOrEqual(180_000);
  });

  it('is given up when the server refused it', () => {
    expect(sentIsLost('refused', Date.now(), Date.now())).toBe(true);
  });

  it('is stored with the time it was sent', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    expect(readSent('mclip')).toBeNull();
    keepSent('mclip', '5sig', 1234);
    expect(readSent('mclip')).toEqual({ signature: '5sig', at: 1234 });
    forgetSent('mclip');
    expect(readSent('mclip')).toBeNull();
    // A value with no time: its age is unknown, so it counts as old.
    store.set('oncomms.sent.mold', '5old');
    expect(readSent('mold')).toEqual({ signature: '5old', at: 0 });
  });

  it('is simply not there in a browser that blocks storage', () => {
    expect(readSent('mblocked')).toBeNull();
    expect(() => keepSent('mblocked', '5sig')).not.toThrow();
  });
});

describe('the player on a short screen', () => {
  it('hides the time when the bar has no room for it', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    expect(css).toMatch(/\.player \{[^}]*container-type: inline-size/);
    expect(css).toMatch(/@container \(max-width: 250px\) \{\s*\.player-time \{\s*visibility: hidden;/);
  });
});
