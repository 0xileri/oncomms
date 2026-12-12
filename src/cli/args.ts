/** Minimal `--name value` argument parser. Bare words are returned in `_`. */
export function parseArgs(argv: string[]): { _: string[]; [k: string]: string | string[] } {
  const out: { _: string[]; [k: string]: string | string[] } = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[a.slice(2)] = 'true';
      else {
        out[a.slice(2)] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

/** Load KEY=VALUE lines from .env into process.env, without overriding. */
export async function loadEnv(): Promise<void> {
  const { readFile } = await import('node:fs/promises');
  try {
    const text = await readFile('.env', 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
    }
  } catch {
    // No .env file: fine.
  }
}

export function toEpoch(value: string): number {
  if (/^\d+$/.test(value)) return Number(value);
  // Times are UTC everywhere in this project: a date-time with no zone is read as UTC, not as this machine's local time.
  const zoned = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value) ? `${value.replace(' ', 'T')}Z` : value;
  const ms = Date.parse(zoned);
  if (Number.isNaN(ms)) throw new Error(`Not a time: ${value}`);
  return Math.floor(ms / 1000);
}
