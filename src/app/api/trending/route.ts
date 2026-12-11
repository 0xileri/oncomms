import { CoinGeckoClient } from '../../../core/coingecko';
import { within } from '../../../server/deadline';

export const dynamic = 'force-dynamic';

interface Trending {
  address: string;
  name: string;
  dex: string;
  volumeUsd1h: number;
  change1h: number;
}

interface RawPool {
  attributes?: {
    address?: string;
    name?: string;
    volume_usd?: { h1?: string };
    price_change_percentage?: { h1?: string };
  };
  relationships?: { dex?: { data?: { id?: string } } };
}

interface Cache {
  /** When the pools were last fetched, epoch seconds. */
  at: number;
  pools: Trending[];
  /** When a fetch last failed, so the next one waits. */
  failedAt: number;
  /** The fetch under way, shared by every request that arrives meanwhile. */
  loading: Promise<void> | null;
}

const g = globalThis as unknown as { __oncommsTrendingPools?: Cache };
const cache: Cache = (g.__oncommsTrendingPools ??= { at: 0, pools: [], failedAt: 0, loading: null });
const KEEP_SECONDS = 300;
const RETRY_SECONDS = 60;
/** How long one request waits for fresh pools before it answers with the ones it has. */
const WAIT_MS = 8000;

async function refresh(): Promise<void> {
  try {
    // No retries: a busy key is not asked again for a list the page can do without.
    const client = new CoinGeckoClient({ retries: 0 });
    const body = (await client.get('/networks/solana/trending_pools', { duration: '1h' })) as { data?: RawPool[] };
    cache.pools = (body.data ?? [])
      .map((p) => ({
        address: p.attributes?.address ?? '',
        name: p.attributes?.name ?? '',
        dex: p.relationships?.dex?.data?.id ?? '',
        volumeUsd1h: Number(p.attributes?.volume_usd?.h1 ?? 0),
        change1h: Number(p.attributes?.price_change_percentage?.h1 ?? 0),
      }))
      .filter((p) => p.address && p.name)
      .slice(0, 8);
    cache.at = Date.now() / 1000;
  } catch (err) {
    cache.failedAt = Date.now() / 1000;
    console.error('[trending] failed:', err);
  } finally {
    cache.loading = null;
  }
}

/** Solana pools trending on CoinGecko right now, as starting points for a clip. */
export async function GET(): Promise<Response> {
  const now = Date.now() / 1000;
  if (now - cache.at > KEEP_SECONDS && now - cache.failedAt > RETRY_SECONDS) {
    // One fetch at a time, however many visitors ask. A slow one is left to finish for the next request.
    cache.loading ??= refresh();
    await within(cache.loading, WAIT_MS, 'Trending pools').catch(() => {});
  }
  return Response.json({ pools: cache.pools });
}
