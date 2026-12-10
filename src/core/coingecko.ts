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
}

export class CoinGeckoClient {
  readonly mode: ApiMode;
  private readonly base: string;
  private readonly headers: Record<string, string>;
  private readonly minGapMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly log: (msg: string) => void;
  private lastCall = 0;
  calls = 0;

  constructor(opts: ClientOptions = {}) {
    const key = opts.apiKey ?? process.env.COINGECKO_API_KEY ?? '';
    const plan = (opts.plan ?? process.env.COINGECKO_PLAN ?? 'pro').toLowerCase();
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.log = opts.log ?? (() => {});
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
    for (;;) {
      const wait = this.lastCall + this.minGapMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastCall = Date.now();
      this.calls++;
      const res = await this.fetchImpl(url, { headers: this.headers });
      if (res.ok) return (await res.json()) as T;
      const body = (await res.text()).slice(0, 300);
      if ((res.status === 429 || res.status >= 500) && attempt < 5) {
        attempt++;
        const backoff = Math.min(30000, 2000 * 2 ** (attempt - 1));
        this.log(`HTTP ${res.status} on ${path}; retry ${attempt} in ${backoff} ms`);
        await sleep(backoff);
        continue;
      }
      throw new Error(`CoinGecko ${res.status} on ${path}: ${body}`);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
