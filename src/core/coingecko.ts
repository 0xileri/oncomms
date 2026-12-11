/**
 * Thin client for CoinGecko's onchain API.
 *
 * - With COINGECKO_API_KEY and COINGECKO_PLAN=pro (default): pro-api.coingecko.com
 * - With COINGECKO_API_KEY and COINGECKO_PLAN=demo: api.coingecko.com
 * - With no key: the public GeckoTerminal API, which serves the same onchain
 *   data with the same shapes. Development only; it has no time-range trades
 *   and no liquidity events.
 */
export type ApiMode = 'coingecko-pro' | 'coingecko-demo' | 'geckoterminal-public';

export interface ClientOptions {
  apiKey?: string;
  plan?: string;
  fetchImpl?: typeof fetch;
  log?: (msg: string) => void;
  /** How long one request may take, in milliseconds. */
  timeoutMs?: number;
  /** How many times a request is sent again after a 429, a 5xx or a network error. 0 turns retries off. */
  retries?: number;
  /** Pause between requests and first wait before a retry, in milliseconds. The defaults suit the plan; tests shorten them. */
  minGapMs?: number;
  backoffMs?: number;
  /** Aborting it ends the request in progress and stops the client from sending or retrying any other. */
  signal?: AbortSignal;
}

/** A request the API answered with an error status, or could not be completed at all (status 0). */
export class CoinGeckoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'CoinGeckoError';
  }
}

/** Longest wait between two tries, whatever the API asks for. */
const MAX_BACKOFF_MS = 16_000;

/**
 * When the next request to each API host may start. Shared by every client in
 * the process, because they share one key and one rate limit.
 */
const nextSlot = new Map<string, number>();

export class CoinGeckoClient {
  readonly mode: ApiMode;
  private readonly base: string;
  private readonly headers: Record<string, string>;
  private minGapMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly log: (msg: string) => void;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly backoffMs: number;
  private readonly signal: AbortSignal | undefined;
  calls = 0;

  constructor(opts: ClientOptions = {}) {
    const key = opts.apiKey ?? process.env.COINGECKO_API_KEY ?? '';
    const plan = (opts.plan ?? process.env.COINGECKO_PLAN ?? 'pro').toLowerCase();
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.log = opts.log ?? (() => {});
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.retries = opts.retries ?? 4;
    this.backoffMs = opts.backoffMs ?? 2000;
    this.signal = opts.signal;
    this.headers = { accept: 'application/json' };
    if (key && plan === 'demo') {
      this.mode = 'coingecko-demo';
      this.base = 'https://api.coingecko.com/api/v3/onchain';
      this.headers['x-cg-demo-api-key'] = key;
      this.minGapMs = 2200;
    } else if (key) {
      this.mode = 'coingecko-pro';
      this.base = 'https://pro-api.coingecko.com/api/v3/onchain';
      this.headers['x-cg-pro-api-key'] = key;
      this.minGapMs = 150;
    } else {
      this.mode = 'geckoterminal-public';
      this.base = 'https://api.geckoterminal.com/api/v2';
      this.minGapMs = 2500;
    }
    if (opts.minGapMs !== undefined) this.minGapMs = opts.minGapMs;
  }

  /** True when time-range trades and liquidity events can be requested. */
  get hasAnalystEndpoints(): boolean {
    return this.mode === 'coingecko-pro';
  }

  async get<T = unknown>(path: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    let attempt = 0;
    const givenUp = (): CoinGeckoError => new CoinGeckoError(`CoinGecko request given up (aborted) on ${path}`, 0);
    for (;;) {
      // Work that was given up takes no more slots of the shared rate limit.
      if (this.signal?.aborted) throw givenUp();
      // Take the next free slot, so requests from every client stay spaced out.
      const now = Date.now();
      const at = Math.max(now, nextSlot.get(this.base) ?? 0);
      nextSlot.set(this.base, at + this.minGapMs);
      if (at > now) await sleep(at - now);
      if (this.signal?.aborted) throw givenUp();
      this.calls++;

      let failure: CoinGeckoError;
      let retryAfterMs = 0;
      try {
        const res = await this.fetchImpl(url, {
          headers: this.headers,
          signal: this.signal ? AbortSignal.any([AbortSignal.timeout(this.timeoutMs), this.signal]) : AbortSignal.timeout(this.timeoutMs),
        });
        if (res.ok) return (await res.json()) as T;
        const body = (await res.text()).slice(0, 300);
        failure = new CoinGeckoError(`CoinGecko ${res.status} on ${path}: ${body}`, res.status);
        // Not found, bad request, bad key: asking again will not change the answer.
        if (res.status !== 429 && res.status < 500) throw failure;
        const asked = Number(res.headers.get('retry-after'));
        if (Number.isFinite(asked) && asked > 0) retryAfterMs = asked * 1000;
      } catch (err) {
        if (err instanceof CoinGeckoError) throw err;
        if (this.signal?.aborted) throw givenUp();
        // The connection failed, stalled past the time limit, or the body was cut short.
        failure = new CoinGeckoError(`CoinGecko could not be reached (network error) on ${path}: ${err instanceof Error ? err.message : String(err)}`, 0);
      }
      if (attempt >= this.retries) throw failure;
      attempt++;
      const backoff = Math.min(MAX_BACKOFF_MS, Math.max(retryAfterMs, this.backoffMs * 2 ** (attempt - 1)));
      this.log(`${failure.status ? `HTTP ${failure.status}` : 'network error'} on ${path}; retry ${attempt} in ${backoff} ms`);
      await sleep(backoff);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
