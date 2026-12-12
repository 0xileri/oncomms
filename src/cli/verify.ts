/**
 * Check a clip against its trade record and against Solana.
 *
 *   npm run verify -- my-window                       # a sample in this repo
 *   npm run verify -- https://<site>/clip/<id>        # a clip made on the site
 *   npm run verify -- my-window --trades 20           # check 20 more trades, spread across the window
 *   npm run verify -- my-window --trades all          # check every trade (slow)
 *   npm run verify -- my-window --seed 7              # repeat an earlier run's sample
 *
 * The clip and its record are fetched from the site or read from this repo;
 * everything else is worked out here or read from Solana.
 *
 * 1. Recomputes the trade record hash and compares it with the clip.
 * 2. Re-runs event detection on the record and compares the event list hash.
 * 3. Checks each commentary line is one of the selected events, and runs the
 *    fact check on each caption against that event's facts.
 * 4. Recomputes the caption hash. Clips made before captions were hashed have
 *    none, and the output says so.
 * 5. Reads the match report memo from Solana mainnet and compares the hashes,
 *    the pool and the window, checks that the On Comms wallet signed it, and
 *    shows when it was written.
 * 6. Reads trades back from Solana mainnet and checks each one: every trade
 *    the commentary links to, and a random sample spread across the window.
 *
 * The wallet and the cluster a report is held to are fixed in the code
 * (ONCOMMS_WALLET in src/core/report.ts), not taken from the clip. For a clip
 * from your own copy of the site, name your wallet and cluster:
 *
 *   npm run verify -- <clip URL> --wallet <address> --cluster devnet
 *
 * Not checked, because the chain cannot show it from here: that no trade is
 * missing from the record, and the USD values, which come from CoinGecko.
 * The voice track and the chart are not covered by any hash.
 */
import { readFile } from 'node:fs/promises';
import { PublicKey } from '@solana/web3.js';
import { hashOf } from '../core/canonical';
import type { ClipData } from '../core/clip-types';
import { detect, detectorVersionOf } from '../core/detect';
import { checkLiquidity, findPoolAccounts, findTokenVaults } from '../core/liquidity';
import { ONCOMMS_CLUSTER, ONCOMMS_WALLET, checkTrade, explorerUrl, memoProblem, readReport, rpcUrl, type Cluster } from '../core/report';
import type { Trade, TradeRecord } from '../core/types';
import { loadEnv, parseArgs } from './args';
import { checkCaptionHash, checkClipAgainstRecord, checkLines, checkReport, checkWords, parseSeed, parseTradeCount, pickTrades, type Finding } from './verify-checks';

const USAGE = 'Usage: npm run verify -- <sample name | clip page URL> [--trades <number, at least 1 | all>] [--seed <number>] [--wallet <address>] [--cluster devnet|mainnet-beta]';

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

await loadEnv();
const args = parseArgs(process.argv.slice(2));
const target = args._[0];
if (!target) stop(USAGE);
const extra = parseTradeCount(args.trades);
if (extra === null) stop(`--trades must be a whole number of at least 1, or "all". Nothing was checked.\n${USAGE}`);
const seed = parseSeed(args.seed, Math.floor(Math.random() * 2 ** 32));
if (seed === null) stop(`--seed must be a whole number. Nothing was checked.\n${USAGE}`);

// The wallet and cluster a report must match. Changed only by an explicit flag.
let expectedWallet = ONCOMMS_WALLET;
let expectedCluster: Cluster = ONCOMMS_CLUSTER;
if (args.wallet !== undefined) {
  try {
    expectedWallet = new PublicKey(String(args.wallet)).toBase58();
  } catch {
    stop(`--wallet must be a Solana address. Nothing was checked.\n${USAGE}`);
  }
}
if (args.cluster !== undefined) {
  if (args.cluster !== 'devnet' && args.cluster !== 'mainnet-beta') stop(`--cluster must be devnet or mainnet-beta. Nothing was checked.\n${USAGE}`);
  expectedCluster = args.cluster;
}
const overridden = expectedWallet !== ONCOMMS_WALLET || expectedCluster !== ONCOMMS_CLUSTER;

let clip: ClipData;
let record: TradeRecord;
type Author = { cluster: Cluster; signature: string; wallet: string };
const signedBy: { author: Author | null } = { author: null };
try {
  if (/^https?:\/\//.test(target)) {
    const url = new URL(target);
    const id = url.pathname.split('/').filter(Boolean).pop();
    const get = async (what: string): Promise<unknown> => {
      const res = await fetch(`${url.origin}/api/clips/${id}/${what}`, { signal: AbortSignal.timeout(60_000) });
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
} catch (err) {
  stop(`NOT VERIFIED: the clip could not be read, so nothing was checked.\n${err instanceof Error ? err.message : String(err)}`);
}

/** How many times a report is asked for before a node's "no such transaction" is believed. */
const RPC_TRIES = 3;

let failed = 0;
let notes = 0;
const show = (f: Finding): void => {
  if (f.kind === 'fail') failed++;
  if (f.kind === 'note') notes++;
  console.log(`${f.kind === 'pass' ? 'PASS' : f.kind === 'fail' ? 'FAIL' : 'NOTE'}  ${f.what}${f.detail ? `\n      ${f.detail}` : ''}`);
};
const say = (ok: boolean, what: string, detail = ''): void => show({ kind: ok ? 'pass' : 'fail', what, detail });
const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

console.log(`Clip ${clip.id}: ${clip.pool.name} on ${clip.pool.dex}, ${record.trades.length} trades in the record`);
if (overridden) {
  console.log(`\nNOTE  Checking against the wallet and cluster given on the command line, not the On Comms ones:`);
  console.log(`      wallet ${expectedWallet}${expectedWallet === ONCOMMS_WALLET ? ' (the On Comms wallet)' : ''}, cluster ${expectedCluster}`);
  console.log(`      A pass says the clip matches a report from that wallet. It says nothing about the On Comms site.`);
}
console.log('');

// 1. The record is the one the clip was made from.
const recordHash = hashOf(record);
say(recordHash === clip.hashes.record, 'Trade record hash matches the clip', recordHash);

// 2. The events follow from the record alone. The record says which detector version reads it, and the record's hash covers that.
const list = detect(record);
const eventsHash = hashOf(list);
say(eventsHash === clip.hashes.events, `Event list re-derived from the record (detector version ${detectorVersionOf(record)}) matches the clip`, eventsHash);
show(checkClipAgainstRecord(clip, record));

// 3. Every line is one of those events, and says only what that event's facts allow.
show(checkLines(clip, list));
show(checkWords(clip, list, record.token.symbol));

// 4. The captions are the ones that were hashed.
const captions = checkCaptionHash(clip, list);
show(captions.finding);

// 5. The match report onchain says the same, and the expected wallet signed it.
if (!clip.report) {
  say(false, 'Match report is onchain', 'this clip has no match report yet');
} else if (clip.report.cluster !== expectedCluster) {
  // Nothing is read from a cluster the report is not expected on: a memo there proves less, and devnet memos cost nothing.
  say(false, `Match report is on Solana ${expectedCluster}`, `the clip says its report is on ${clip.report.cluster}. To check it against a report on that cluster, pass --cluster ${clip.report.cluster}.`);
} else {
  try {
    console.log(`\nMatch report: ${explorerUrl({ cluster: expectedCluster, signature: clip.report.signature })}`);
    const onchain = await readReport({ cluster: expectedCluster, signature: clip.report.signature }, RPC_TRIES);
    for (const f of checkReport(onchain, clip, record, list, { wallet: expectedWallet, cluster: expectedCluster, recordHash, eventsHash, linesHash: captions.hash })) show(f);
  } catch (err) {
    say(false, `Match report could be read from Solana ${expectedCluster}`, reason(err));
  }
}

// The author's signature, when the clip has one.
const author = signedBy.author;
if (author) {
  try {
    const onchain = await readReport({ cluster: expectedCluster, signature: author.signature }, RPC_TRIES);
    const hashes = { record: recordHash, events: eventsHash, ...(clip.hashes.lines !== undefined ? { lines: captions.hash } : {}) };
    const problem = memoProblem(onchain.memo, { pool: record.pool, hashes }, 'author');
    const signer = onchain.signers[0] === author.wallet && onchain.memoSigners.includes(author.wallet);
    say(
      problem === null && signer,
      'Author memo carries the same hashes and is signed by the "called by" wallet',
      `${problem ?? (signer ? author.wallet : `signed by ${onchain.signers[0]}, the site says ${author.wallet}`)}\n      ${explorerUrl({ cluster: expectedCluster, signature: author.signature })}`,
    );
  } catch (err) {
    say(false, 'Author signature could be read from Solana', reason(err));
  }
}

// 6. The trades are real: the ones the commentary links to, then a random sample spread across the window.
const bySig = new Map<string, Trade[]>();
for (const t of record.trades) bySig.set(t.sig, [...(bySig.get(t.sig) ?? []), t]);
const pick = pickTrades(record, clip, extra, seed);
const mainnet = rpcUrl('mainnet-beta');
let tradesChecked = 0;
// The pool's own token accounts, for pools whose vaults the pool address does not own. Without them a
// trade is still compared with the accounts the pool owns, and fails if there are none.
let vaults: string[] = [];
try {
  vaults = await findTokenVaults(mainnet, record.pool.address, record.token.address, record.counterToken.address);
} catch {
  // Each trade check below says what it compared.
}
const checkTrades = async (sigs: string[]): Promise<void> => {
  for (const s of sigs) {
    const trades = bySig.get(s)!;
    try {
      const result = await checkTrade(mainnet, trades[0]!, record.pool.address, record.token.address, trades, vaults);
      tradesChecked++;
      const bad = result.checks.filter((c) => !c.ok);
      say(result.ok, `${trades[0]!.side} ${s.slice(0, 8)}… succeeded, block time, pool, sender, direction, amount`, bad.map((c) => `${c.name}: ${c.detail}`).join('; '));
    } catch (err) {
      // A trade that could not be read was not checked: that is a failure, not a pass.
      say(false, `trade ${s.slice(0, 8)}… could be read from Solana`, reason(err));
    }
    await new Promise((r) => setTimeout(r, 600));
  }
};
console.log(`\nChecking the ${pick.spoken.length} trade transaction(s) the commentary links to against Solana mainnet`);
await checkTrades(pick.spoken);
console.log(`\nChecking ${pick.spread.length} more, drawn at random across the record (repeat this draw with --seed ${seed})`);
await checkTrades(pick.spread);
if (tradesChecked === 0) say(false, 'At least one trade was read back from Solana', 'no trade was checked');

// Liquidity moves and LP burns: every one the commentary speaks about, and a
// sample of the others that were read from Solana, are read from Solana again.
const spoken = new Set(clip.lines.flatMap((l) => l.sigs));
const fromChain = record.liquidity.filter((e) => e.source === 'rpc' || spoken.has(e.sig));
const inClip = fromChain.filter((e) => spoken.has(e.sig));
const others = fromChain.filter((e) => !spoken.has(e.sig));
const liquidity = [...inClip, ...(extra === 'all' ? others : others.slice(0, extra))];
if (liquidity.length > 0) {
  console.log(`\nChecking ${liquidity.length} of ${fromChain.length} liquidity event(s) against Solana mainnet`);
  let accounts = null;
  try {
    accounts = await findPoolAccounts(mainnet, record.pool.address, record.token.address, record.counterToken.address);
    if (!accounts) say(false, 'pool has an LP token', 'no LP mint found for the pool');
  } catch (err) {
    say(false, 'The pool’s accounts could be read from Solana', reason(err));
  }
  if (accounts) {
    for (const e of liquidity) {
      try {
        const result = await checkLiquidity(mainnet, e, accounts);
        say(result.ok, `${e.kind === 'burn' ? 'LP burn' : 'liquidity ' + e.kind} ${e.sig.slice(0, 8)}… is what the chain shows`, result.detail);
      } catch (err) {
        say(false, `liquidity ${e.sig.slice(0, 8)}… could be read from Solana`, reason(err));
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  }
}

const count = (n: number): string => n.toLocaleString('en-US');
console.log('');
if (failed === 0) {
  console.log(`VERIFIED: the hashes, the captions and the match report agree, and ${count(tradesChecked)} of ${count(pick.total)} trade transactions were checked on Solana mainnet.`);
  if (overridden) console.log(`Checked against wallet ${expectedWallet} on ${expectedCluster}, given on the command line.`);
  if (notes > 0) console.log(`${notes} note(s) above say what this run could not cover.`);
  console.log('Not checked: that no trade is missing from the record, and USD values. Those come from CoinGecko.');
} else {
  console.log(`NOT VERIFIED: ${failed} check(s) failed.`);
}
process.exit(failed === 0 ? 0 : 1);
