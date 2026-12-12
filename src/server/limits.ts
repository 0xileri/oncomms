/**
 * Limits on new clips. Each one costs a model call and several speech calls,
 * so the public form is capped per visitor and per day. The counts, and the
 * list of matches asked for in the last few minutes, are kept in a small file
 * in the data folder so a restart does not reset them.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './store';

/** A whole number above zero from the environment, or the default when it is missing or not one. */
function setting(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

const PER_VISITOR = setting('CLIPS_PER_VISITOR_PER_DAY', 3);
/** How many new clips one visitor may start in a day, for the page to say before the limit is hit. */
export const PER_VISITOR_LIMIT = PER_VISITOR;
const PER_DAY = setting('CLIPS_PER_DAY', 40);
/** Tries a visitor may start in a day, counting those that were given back. Stops endless free retries. */
const STARTS_PER_VISITOR = PER_VISITOR * 5;
/**
 * Tries the whole site may start in a day, counting those that were given back. A try that fails before the
 * script is written is free for the visitor but still costs data and RPC calls, so those are capped too.
 */
const STARTS_PER_DAY = PER_DAY * 5;
/** The same match asked for again within this time gets the clip already being made. */
const REUSE_SECONDS = 180;

const FILE = path.join(DATA_DIR, 'limits.json');

interface Counters {
  day: string;
  total: number;
  byVisitor: Record<string, number>;
  starts: Record<string, number>;
  /** Every try started today, never given back. */
  startsTotal: number;
  recent: Record<string, { id: string; at: number }>;
}

function empty(): Counters {
  return { day: '', total: 0, byVisitor: {}, starts: {}, startsTotal: 0, recent: {} };
}

function load(): Counters {
  try {
    const saved = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<Counters>;
    return {
      day: typeof saved.day === 'string' ? saved.day : '',
      total: Number.isInteger(saved.total) && saved.total! >= 0 ? saved.total! : 0,
      byVisitor: saved.byVisitor && typeof saved.byVisitor === 'object' ? saved.byVisitor : {},
      starts: saved.starts && typeof saved.starts === 'object' ? saved.starts : {},
      // A file from before this was counted: the visitors' own counts are the best figure there is.
      startsTotal: Number.isInteger(saved.startsTotal) && saved.startsTotal! >= 0 ? saved.startsTotal! : Object.values(saved.starts ?? {}).reduce((sum, n) => sum + (Number.isInteger(n) ? n : 0), 0),
      recent: saved.recent && typeof saved.recent === 'object' ? saved.recent : {},
    };
  } catch {
    return empty();
  }
}

const g = globalThis as unknown as { __oncommsCounters?: Counters };
const counters: Counters = (g.__oncommsCounters ??= load());

let warned = false;

/** Written at once and in one piece: the file is small, and the next request must see it. */
function save(): void {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const partial = `${FILE}.${process.pid}.tmp`;
    writeFileSync(partial, JSON.stringify(counters) + '\n');
    renameSync(partial, FILE);
  } catch (err) {
    if (!warned) console.error('[limits] could not save the counters:', err);
    warned = true;
  }
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function roll(): void {
  if (counters.day === today()) return;
  counters.day = today();
  counters.total = 0;
  counters.byVisitor = {};
  counters.starts = {};
  counters.startsTotal = 0;
}

/** The visitor as a key that does not reveal the address and changes every day. */
function keyFor(visitor: string): string {
  return createHash('sha256').update(`${counters.day}:${visitor}`).digest('hex').slice(0, 16);
}

/**
 * Check the limits and count this try, in one step with nothing in between.
 * Gives the key to hand to `release` if the try turns out not to count, or
 * the reason this visitor may not start a new clip now.
 */
export function reserve(visitor: string): { key: string } | { reason: string } {
  roll();
  const key = keyFor(visitor);
  const full = 'The site has made as many new clips as it can today. Watch one of the finished ones, or come back tomorrow (UTC).';
  if (counters.startsTotal >= STARTS_PER_DAY) return { reason: full };
  if (counters.total >= PER_DAY) return { reason: full };
  if ((counters.byVisitor[key] ?? 0) >= PER_VISITOR) return { reason: `You can call ${PER_VISITOR} new matches a day. Come back tomorrow (UTC).` };
  if ((counters.starts[key] ?? 0) >= STARTS_PER_VISITOR) return { reason: 'Too many tries from this connection today. Come back tomorrow (UTC).' };
  counters.total++;
  counters.byVisitor[key] = (counters.byVisitor[key] ?? 0) + 1;
  counters.starts[key] = (counters.starts[key] ?? 0) + 1;
  counters.startsTotal++;
  save();
  return { key };
}

/**
 * Give a counted try back: to the visitor alone when the site already paid
 * for part of the clip, or to the visitor and the day when nothing was spent.
 * A key from an earlier day does nothing.
 */
export function release(key: string, what: 'visitor' | 'both'): void {
  roll();
  const used = counters.byVisitor[key] ?? 0;
  if (used <= 0) return;
  counters.byVisitor[key] = used - 1;
  if (what === 'both' && counters.total > 0) counters.total--;
  save();
}

function forgetOld(now: number): void {
  for (const [key, hit] of Object.entries(counters.recent)) {
    if (now - hit.at >= REUSE_SECONDS) delete counters.recent[key];
  }
}

/** The clip already asked for with this key in the last few minutes, if any. */
export function recentClip(key: string, now: number): string | null {
  const hit = counters.recent[key];
  return hit && now - hit.at < REUSE_SECONDS ? hit.id : null;
}

export function rememberClip(key: string, id: string, now: number): void {
  forgetOld(now);
  counters.recent[key] = { id, at: now };
  save();
}

/** Stop handing out a clip that failed, so the same match can be tried again at once. */
export function forgetClip(id: string): void {
  let changed = false;
  for (const [key, hit] of Object.entries(counters.recent)) {
    if (hit.id === id) {
      delete counters.recent[key];
      changed = true;
    }
  }
  if (changed) save();
}
