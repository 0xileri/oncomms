/**
 * Write a sample clip's match report to Solana.
 *
 *   npm run report -- my-window
 *
 * Reads samples/<name>/clip.json and records/<name>.json, sends the memo
 * transaction from the On Comms wallet, and saves where it landed in the clip.
 */
import { readFile, writeFile } from 'node:fs/promises';
import type { ClipData } from '../core/clip-types';
import { explorerUrl, loadWallet, memoFor, writeReport } from '../core/report';
import type { TradeRecord } from '../core/types';
import { loadEnv, parseArgs } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
const name = args._[0];
if (!name) {
  console.error('Usage: npm run report -- <name> [--force]');
  process.exit(1);
}
const wallet = loadWallet();
if (!wallet) {
  console.error('No wallet set. Run: npm run wallet -- --new');
  process.exit(1);
}
const file = `samples/${name}/clip.json`;
const clip = JSON.parse(await readFile(file, 'utf8')) as ClipData;
const record = JSON.parse(await readFile(`records/${name}.json`, 'utf8')) as TradeRecord;
if (clip.report && !args.force) {
  console.log(`Already onchain: ${explorerUrl(clip.report)}`);
  process.exit(0);
}
clip.report = await writeReport(memoFor(clip, record.window), wallet);
await writeFile(file, JSON.stringify(clip, null, 1) + '\n');
console.log(`Match report written by ${clip.report.wallet} on ${clip.report.cluster}`);
console.log(explorerUrl(clip.report));
