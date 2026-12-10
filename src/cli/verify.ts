/**
 * Check a clip against Solana, trusting nothing the site says.
 *
 *   npm run verify -- my-window                       # a sample in this repo
 *   npm run verify -- https://<site>/clip/<id>        # a clip made on the site
 *   npm run verify -- my-window --trades 10
 *
 * 1. Recomputes the trade record hash and compares it with the clip.
 * 2. Re-runs event detection on the record and compares the event list hash.
 * 3. Checks each commentary line points at an event in that list.
 * 4. Reads the match report memo from Solana and compares both hashes.
 * 5. Fetches a sample of the trades from Solana mainnet and checks each one.
 */
import { readFile } from 'node:fs/promises';
import { hashOf } from '../core/canonical';
import type { ClipData } from '../core/clip-types';
import { detect } from '../core/detect';
import { checkLiquidity, findPoolAccounts } from '../core/liquidity';
import { checkTrade, explorerUrl, readReport, rpcUrl } from '../core/report';
import type { Trade, TradeRecord } from '../core/types';
import { loadEnv, parseArgs } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
const target = args._[0];
if (!target) {
  console.error('Usage: npm run verify -- <sample name | clip page URL> [--trades 5]');
  process.exit(1);
}
const sampleSize = Number(args.trades ?? 5);

let clip: ClipData;
let record: TradeRecord;
type Author = { cluster: 'devnet' | 'mainnet-beta'; signature: string; wallet: string };
const signedBy: { author: Author | null } = { author: null };
if (/^https?:\/\//.test(target)) {
  const url = new URL(target);
  const id = url.pathname.split('/').filter(Boolean).pop();
  const get = async (what: string): Promise<unknown> => {
    const res = await fetch(`${url.origin}/api/clips/${id}/${what}`);
    if (!res.ok) throw new Error(`Could not fetch the clip's ${what} (${res.status})`);
    return res.json();
  };
  clip = (await get('data')) as ClipData;
  record = (await get('record')) as TradeRecord;
  signedBy.author = ((await get('author')) as { author: Author | null }).author;
} else {
  clip = JSON.parse(await readFile(`samples/${target}/clip.json`, 'utf8')) as ClipData;
  record = JSON.parse(await readFile(`records/${target}.json`, 'utf8')) as TradeRecord;
}

let failed = 0;
const say = (ok: boolean, what: string, detail = ''): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `\n      ${detail}` : ''}`);
};

console.log(`Clip ${clip.id}: ${clip.pool.name} on ${clip.pool.dex}, ${record.trades.length} trades in the record\n`);

// 1. The record is the one the clip was made from.
const recordHash = hashOf(record);
say(recordHash === clip.hashes.record, 'Trade record hash matches the clip', recordHash);

// 2. The events follow from the record alone.
const list = detect(record);
const eventsHash = hashOf(list);
say(eventsHash === clip.hashes.events, 'Event list re-derived from the record matches the clip', eventsHash);

// 3. Every line is one of those events.
const events = new Map(list.events.map((e) => [e.id, e]));
const linesOk = clip.lines.every((l) => {
  const e = events.get(l.eventId);
  return e !== undefined && e.ts === l.ts && e.sigs.join() === l.sigs.join();
});
say(linesOk, `All ${clip.lines.length} commentary lines point at a detected event and its transactions`);

// 4. The match report onchain says the same.
if (!clip.report) {
  say(false, 'Match report is onchain', 'this clip has no match report yet');
} else {
  try {
    const onchain = await readReport(clip.report);
    const same = onchain.memo.record === recordHash && onchain.memo.events === eventsHash && onchain.memo.pool === record.pool.address;
    say(same, `Match report on Solana ${clip.report.cluster} carries the same hashes`, explorerUrl(clip.report));
    say(onchain.signers.includes(clip.report.wallet), 'Match report is signed by the On Comms wallet', clip.report.wallet);
  } catch (err) {
    say(false, 'Match report is onchain', err instanceof Error ? err.message : String(err));
  }
}

// The author's signature, when the clip has one.
const author = signedBy.author;
if (author) {
  try {
    const onchain = await readReport(author);
    const same = onchain.memo.signed === 'author' && onchain.memo.record === recordHash && onchain.memo.events === eventsHash;
    say(same && onchain.signers[0] === author.wallet, 'Author memo carries the same hashes and is signed by the "called by" wallet', `${author.wallet}
      ${explorerUrl(author)}`);
  } catch (err) {
    say(false, 'Author signature is onchain', err instanceof Error ? err.message : String(err));
  }
}

// 5. The trades are real. Start with the ones the commentary links to, then spread across the window.
const bySig = new Map<string, Trade[]>();
for (const t of record.trades) bySig.set(t.sig, [...(bySig.get(t.sig) ?? []), t]);
const picked: string[] = [];
for (const l of clip.lines) for (const s of l.sigs) if (bySig.has(s) && !picked.includes(s) && picked.length < sampleSize) picked.push(s);
const sigs = [...bySig.keys()];
for (let i = 0; picked.length < Math.min(sampleSize, sigs.length) && i < sigs.length; i++) {
  const s = sigs[Math.floor(((i + 0.5) / sampleSize) * sigs.length) % sigs.length]!;
  if (!picked.includes(s)) picked.push(s);
}
const mainnet = rpcUrl('mainnet-beta');
console.log(`\nChecking ${picked.length} trades against Solana mainnet`);
for (const s of picked) {
  const trades = bySig.get(s)!;
  try {
    const result = await checkTrade(mainnet, trades[0]!, record.pool.address, record.token.address, trades);
    const bad = result.checks.filter((c) => !c.ok);
    say(result.ok, `${trades[0]!.side} ${s.slice(0, 8)}… succeeded, block time, pool, sender, direction, amount`, bad.map((c) => `${c.name}: ${c.detail}`).join('; '));
  } catch (err) {
    say(false, `trade ${s.slice(0, 8)}…`, err instanceof Error ? err.message : String(err));
  }
  await new Promise((r) => setTimeout(r, 600));
}

// 6. Liquidity moves and LP burns: the ones the commentary speaks about, and
// every one that was read from Solana, are read from Solana again.
const spoken = new Set(clip.lines.flatMap((l) => l.sigs));
const fromChain = record.liquidity.filter((e) => e.source === 'rpc' || spoken.has(e.sig));
if (fromChain.length > 0) {
  console.log(`\nChecking ${Math.min(fromChain.length, sampleSize)} liquidity event(s) against Solana mainnet`);
  const accounts = await findPoolAccounts(mainnet, record.pool.address, record.token.address, record.counterToken.address);
  if (!accounts) say(false, 'pool has an LP token', 'no LP mint found for the pool');
  else {
    const inClip = new Set(clip.lines.flatMap((l) => l.sigs));
    const order = [...fromChain].sort((a, b) => Number(inClip.has(b.sig)) - Number(inClip.has(a.sig)));
    for (const e of order.slice(0, sampleSize)) {
      try {
        const result = await checkLiquidity(mainnet, e, accounts);
        say(result.ok, `${e.kind === 'burn' ? 'LP burn' : 'liquidity ' + e.kind} ${e.sig.slice(0, 8)}… is what the chain shows`, result.detail);
      } catch (err) {
        say(false, `liquidity ${e.sig.slice(0, 8)}…`, err instanceof Error ? err.message : String(err));
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  }
}

console.log(failed === 0 ? '\nVERIFIED: every check passed.' : `\nNOT VERIFIED: ${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
