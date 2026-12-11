/**
 * Who may sign a clip as "called by": the browser that asked for it. When a
 * clip is started the browser is handed a random secret, once, and the clip
 * keeps only the secret's hash. The sign calls ask for the secret back.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

function hashOfSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

/** A new secret for the browser, and the hash the clip keeps. */
export function newClaim(): { secret: string; hash: string } {
  const secret = randomBytes(24).toString('base64url');
  return { secret, hash: hashOfSecret(secret) };
}

/** Whether this is the secret behind a clip's stored hash. A clip with no stored hash has no maker who can prove it. */
export function claimMatches(secret: unknown, hash: string | undefined): boolean {
  if (typeof secret !== 'string' || secret.length < 16 || secret.length > 128 || !hash) return false;
  const given = Buffer.from(hashOfSecret(secret), 'hex');
  const kept = Buffer.from(hash, 'hex');
  return given.length === kept.length && timingSafeEqual(given, kept);
}

// Recent calls per key, kept in memory: the counts only need to hold for a minute.
const g = globalThis as unknown as { __oncommsCalls?: Map<string, number[]> };
const calls = (g.__oncommsCalls ??= new Map<string, number[]>());

/**
 * Count one call under a key and say whether it is within `max` calls per
 * `windowMs`. A refused call is not counted.
 */
export function allow(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const recent = (calls.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= max) {
    calls.set(key, recent);
    return false;
  }
  recent.push(now);
  calls.set(key, recent);
  // Keys that have gone quiet are dropped now and then, so the map stays small.
  if (calls.size > 500) {
    for (const [k, times] of calls) if (times.every((at) => now - at >= windowMs)) calls.delete(k);
  }
  return true;
}
