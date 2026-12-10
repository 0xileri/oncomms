/**
 * Record a pool's trades, candles and liquidity events for a window.
 *
 *   npm run record -- --pool <address> --minutes 30 --name my-window
 *   npm run record -- --token <mint> --from 2026-12-09T17:00:00Z --to 2026-12-09T17:40:00Z
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { hashOf } from '../core/canonical';
import { CoinGeckoClient } from '../core/coingecko';
import { buildRecord } from '../core/record';
import { rpcUrl } from '../core/report';
import { loadEnv, parseArgs, toEpoch } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
if (!args.pool && !args.token) {
  console.error('Usage: npm run record -- --pool <address> | --token <mint> [--minutes 30] [--from ISO --to ISO] [--name label]');
  process.exit(1);
}

const client = new CoinGeckoClient({ log: (m) => console.error(m) });
if (client.mode === 'geckoterminal-public') {
  console.error('No COINGECKO_API_KEY set: using public access. Only the latest 300 trades are available and there are no liquidity events.');
}

const record = await buildRecord(client, {
  pool: args.pool as string | undefined,
  token: args.token as string | undefined,
  minutes: args.minutes ? Number(args.minutes) : undefined,
  from: args.from ? toEpoch(args.from as string) : undefined,
  to: args.to ? toEpoch(args.to as string) : undefined,
  maxTrades: args['max-trades'] ? Number(args['max-trades']) : undefined,
  rpc: args['no-rpc'] ? undefined : rpcUrl('mainnet-beta'),
  rpcTimeoutMs: 60_000,
});

const label = (args.name as string | undefined) ?? `${record.token.symbol.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${record.window.to}`;
await mkdir('records', { recursive: true });
const path = `records/${label}.json`;
await writeFile(path, JSON.stringify(record, null, 1) + '\n');

const inWindow = record.trades.filter((t) => t.ts >= record.window.from).length;
console.log(`Saved ${path}`);
console.log(`  ${record.pool.name} on ${record.pool.dex}`);
console.log(`  window ${new Date(record.window.from * 1000).toISOString()} to ${new Date(record.window.to * 1000).toISOString()}${record.source.windowShortened ? ' (shortened to keep full counts)' : ''}`);
console.log(`  ${inWindow} trades in window, ${record.trades.length - inWindow} lead-in, ${record.candles.length} candles, ${record.liquidity.length} liquidity events (coverage: ${record.liquidityCoverage})`);
console.log(`  ${client.calls} API calls via ${client.mode}`);
console.log(`  record hash ${hashOf(record)}`);
