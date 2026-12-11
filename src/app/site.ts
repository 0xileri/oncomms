/**
 * Facts about the site and small text helpers shared by the pages.
 * No Node imports and no React: this file is loaded on the server, in the browser and in tests.
 */

type Env = Record<string, string | undefined>;

const DEFAULT_SITE_URL = 'https://oncomms.up.railway.app';

/**
 * The site's address from the server's settings. A value without https:// gets it,
 * and one that is still not an address is passed over: a typing mistake in SITE_URL
 * must not take every page down.
 */
export function siteUrl(env: Env): string {
  for (const raw of [env.SITE_URL, env.RAILWAY_PUBLIC_DOMAIN]) {
    const text = (raw ?? '').trim().replace(/\/+$/, '');
    if (!text) continue;
    try {
      const url = new URL(/^https?:/i.test(text) ? text : `https://${text}`);
      if (url.hostname) return url.origin + url.pathname.replace(/\/+$/, '');
    } catch {
      // Not an address.
    }
  }
  return DEFAULT_SITE_URL;
}

/**
 * Where the site is served. Link previews need absolute addresses.
 * Server only: a browser cannot read these settings and always gets the default,
 * so a page that prints the address is handed it by the server.
 */
export const SITE_URL = siteUrl({ SITE_URL: process.env.SITE_URL, RAILWAY_PUBLIC_DOMAIN: process.env.RAILWAY_PUBLIC_DOMAIN });

/** The source code, where `npm run verify` is run from. */
export const REPO_URL = 'https://github.com/0xileri/oncomms';

/**
 * The link to the source code, or null while the repository is private: a link
 * that answers 404 is not put on a page. Set REPO_PUBLIC=1 once it is public.
 * Server only, read on each request, so no new build is needed.
 */
export function repoLink(env: Env): string | null {
  return /^(1|true|yes)$/i.test((env.REPO_PUBLIC ?? '').trim()) ? REPO_URL : null;
}

/** How many two-second checks a new clip waits for its match report before it is shown without one. */
export const REPORT_GRACE_CHECKS = 3;

/**
 * Whether the page of a clip being made should open the clip now. The clip can be
 * played from the "reporting" stage on, but its match report lands a second or two
 * later, so the page waits a few checks for it instead of opening without it.
 */
export function opensClip(stage: string, reportingChecks: number): boolean {
  return stage === 'rendering' || stage === 'done' || (stage === 'reporting' && reportingChecks >= REPORT_GRACE_CHECKS);
}

/** The calls of the video player that the sound button uses. */
interface Sound {
  isMuted(): boolean;
  mute(): void;
  unmute(): void;
  getVolume(): number;
  setVolume(volume: number): void;
}

/**
 * Turn the player's sound off or on. The player also counts as muted at volume 0,
 * which unmute() leaves alone, so turning sound on sets a volume as well.
 */
export function toggleSound(player: Sound): void {
  if (!player.isMuted()) return player.mute();
  player.unmute();
  if (player.getVolume() === 0) player.setVolume(1);
}

/** CoinGecko's page about the API the trades come from. */
export const COINGECKO_API_URL = 'https://www.coingecko.com/en/api';

export const SITE_DESCRIPTION = 'Football-style commentary clips for Solana tokens, where every line is a real onchain event.';

/**
 * A token symbol or pool name as it is shown on a page. Whoever created the token chose
 * this text, so it is kept on one line and cut to a length that cannot take a page over.
 */
export function shownName(raw: unknown, max = 24): string {
  const text = String(raw ?? '')
    // Control and invisible formatting characters, including the ones that reverse text direction.
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(text);
  if (chars.length <= max) return text || '?';
  return chars.slice(0, max - 1).join('').trimEnd() + '…';
}

/** The line with the most capitals: the commentator's loudest call. */
export function loudestLine<T extends { caption: string }>(lines: readonly T[]): T | undefined {
  const caps = (x: string): number => x.replace(/[^A-Z]/g, '').length;
  let best: T | undefined;
  for (const l of lines) if (!best || caps(l.caption) > caps(best.caption)) best = l;
  return best;
}

/** Which line is being spoken at a given audio time, or -1 before the first one. */
export function lineAt(lines: readonly { start: number }[], seconds: number): number {
  let at = -1;
  lines.forEach((l, i) => {
    if (seconds >= l.start - 0.05) at = i;
  });
  return at;
}

/** Audio time as m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "1 match", "2 matches", "5,432 trades". */
export function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}
