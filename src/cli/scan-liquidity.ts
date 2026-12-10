/**
 * Look through new and trending Solana pools for recent liquidity moves and
 * LP burns, to find windows worth recording.
 *
 *   npm run scan:liquidity -- [--hours 6] [--pages 3]
 */
import { CoinGeckoClient } from '../core/coingecko';
import { readLiquidity } from '../core/liquidity';
import { rpcUrl } from '../core/report';
import { loadEnv, parseArgs } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
const hours = Number(args.hours ?? 6);
const pages = Number(args.pages ?? 3);
const client = new CoinGeckoClient({ log: () => {} });
const rpc = rpcUrl('mainnet-beta');
const now = Math.floor(Date.now() / 1000);

interface RawPool {
  attributes: { address: string; name: string; reserve_in_usd?: string; volume_usd?: { h1?: string } };
  relationships: { base_token: { data: { id: string } }; quote_token: { data: { id: string } }; dex: { data: { id: string } } };
}

const seen = new Map<string, RawPool>();
for (const list of ['trending_pools', 'new_pools']) {
  for (let page = 1; page <= pages; page++) {
    try {
      const body = await client.get<{ data: RawPool[] }>(`/networks/solana/${list}`, { page });
      for (const p of body.data) seen.set(p.attributes.address, p);
    } catch {
      break;
    }
  }
}
console.log(`${seen.size} pools to look at, last ${hours}h\n`);
const utc = (ts: number): string => new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ');
for (const p of seen.values()) {
  const mint = (id: string): string => id.replace(/^solana_/, '');
  const dex = p.relationships.dex.data.id;
  try {
    const read = await readLiquidity(rpc, {
      pool: p.attributes.address,
      tokenMint: mint(p.relationships.base_token.data.id),
      counterMint: mint(p.relationships.quote_token.data.id),
      from: now - hours * 3600,
      to: now,
      trades: [],
      timeoutMs: 25_000,
    });
    if (!read.covered) {
      console.log(`-  ${p.attributes.name} [${dex}] not covered: ${read.reason}`);
      continue;
    }
    console.log(`${read.events.length > 0 ? '*' : ' '}  ${p.attributes.name} [${dex}] ${p.attributes.address} reserve $${Math.round(Number(p.attributes.reserve_in_usd ?? 0))}, 1h volume $${Math.round(Number(p.attributes.volume_usd?.h1 ?? 0))}: ${read.events.length} event(s)`);
    for (const e of read.events) {
      console.log(`     ${utc(e.ts)} ${e.kind} ${e.kind === 'burn' ? `${e.lpAmount} LP${e.lpSharePct !== undefined ? ` (${e.lpSharePct}%)` : ''}` : `${e.tokenAmount} tokens`} ${e.sig.slice(0, 12)}…`);
    }
  } catch (err) {
    console.log(`!  ${p.attributes.name} [${dex}] ${err instanceof Error ? err.message : err}`);
  }
}
