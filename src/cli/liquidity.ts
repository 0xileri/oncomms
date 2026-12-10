/**
 * Read a pool's liquidity adds, removals and LP burns from Solana mainnet.
 *
 *   npm run liquidity -- <pool address> --token <mint> --counter <mint> [--minutes 60]
 *   npm run liquidity -- --record records/my-window.json
 *
 * With --record, the pool, the tokens, the window and the prices come from a
 * stored trade record. Without one, the window is the last --minutes and
 * values are shown in tokens only.
 */
import { readFile } from 'node:fs/promises';
import { readLiquidity } from '../core/liquidity';
import { rpcUrl } from '../core/report';
import type { TradeRecord } from '../core/types';
import { loadEnv, parseArgs } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
const rpc = rpcUrl('mainnet-beta');
const now = Math.floor(Date.now() / 1000);

let pool = args._[0];
let tokenMint = String(args.token ?? '');
let counterMint = String(args.counter ?? '');
let from = now - Number(args.minutes ?? 60) * 60;
let to = now;
let trades: TradeRecord['trades'] = [];
if (args.record) {
  const record = JSON.parse(await readFile(String(args.record), 'utf8')) as TradeRecord;
  pool = record.pool.address;
  tokenMint = record.token.address;
  counterMint = record.counterToken.address;
  from = record.window.from;
  to = record.window.to;
  trades = record.trades;
}
if (!pool || !tokenMint || !counterMint) {
  console.error('Usage: npm run liquidity -- <pool> --token <mint> --counter <mint> [--minutes 60]\n       npm run liquidity -- --record records/<name>.json');
  process.exit(1);
}

const started = Date.now();
const read = await readLiquidity(rpc, { pool, tokenMint, counterMint, from, to, trades, timeoutMs: 120_000 });
const utc = (ts: number): string => new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ');
console.log(`Pool ${pool}`);
console.log(`Window ${utc(from)} to ${utc(to)} UTC`);
if (!read.covered) {
  console.log(`Not covered: ${read.reason}.`);
  process.exit(0);
}
console.log(`LP mint ${read.lpMint}`);
console.log(`${read.events.length} liquidity event(s), read in ${((Date.now() - started) / 1000).toFixed(1)}s\n`);
for (const e of read.events) {
  const what =
    e.kind === 'burn'
      ? `LP burn    ${e.lpAmount} LP tokens${e.lpSharePct !== undefined ? ` (${e.lpSharePct}% of all LP tokens)` : ''}`
      : `${e.kind === 'add' ? 'add   ' : 'remove'}     ${e.tokenAmount} tokens${trades.length > 0 ? `, about $${e.usd}` : ''}`;
  console.log(`${utc(e.ts)}  ${what}\n                     https://solscan.io/tx/${e.sig}`);
}
