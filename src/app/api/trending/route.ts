import { CoinGeckoClient } from '../../../core/coingecko';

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

const g = globalThis as unknown as { __oncommsTrending?: { at: number; pools: Trending[] } };
const KEEP_SECONDS = 300;

/** Solana pools trending on CoinGecko right now, as starting points for a clip. */
export async function GET(): Promise<Response> {
  const now = Date.now() / 1000;
  if (!g.__oncommsTrending || now - g.__oncommsTrending.at > KEEP_SECONDS) {
    try {
      const client = new CoinGeckoClient();
      const body = (await client.get('/networks/solana/trending_pools', { duration: '1h' })) as { data?: RawPool[] };
      const pools = (body.data ?? [])
        .map((p) => ({
          address: p.attributes?.address ?? '',
          name: p.attributes?.name ?? '',
          dex: p.relationships?.dex?.data?.id ?? '',
          volumeUsd1h: Number(p.attributes?.volume_usd?.h1 ?? 0),
          change1h: Number(p.attributes?.price_change_percentage?.h1 ?? 0),
        }))
        .filter((p) => p.address && p.name)
        .slice(0, 8);
      g.__oncommsTrending = { at: now, pools };
    } catch (err) {
      console.error('[trending] failed:', err);
      return Response.json({ pools: g.__oncommsTrending?.pools ?? [] });
    }
  }
  return Response.json({ pools: g.__oncommsTrending.pools });
}
