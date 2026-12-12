/**
 * The match report: a clip's hashes written to Solana in a memo transaction,
 * and the checks that read it and the trades back from the chain.
 */
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import type { ClipData, ReportRef } from './clip-types';
import type { Trade } from './types';

export type { ReportRef } from './clip-types';

export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export type Cluster = 'devnet' | 'mainnet-beta';

/**
 * The wallet that writes match reports for the On Comms site, and the cluster
 * it writes them to. `npm run verify` holds a report to these two, not to
 * what the clip says about itself. Someone running their own copy of the site
 * with another wallet passes it to verify with --wallet.
 */
export const ONCOMMS_WALLET = 'E3PsBDn26EYavoxU72EdrF68tqM6kUsdrJ4cFmjzHmnZ';
export const ONCOMMS_CLUSTER: Cluster = 'mainnet-beta';

/** What the memo says. Keys are short: a memo is limited in size. */
export interface ReportMemo {
  app: 'oncomms';
  v: 1;
  /** Pool address. */
  pool: string;
  /** Window start and end, epoch seconds (UTC). */
  from: number;
  to: number;
  /** SHA-256 of the canonical trade record. */
  record: string;
  /** SHA-256 of the canonical event list. */
  events: string;
  /** SHA-256 of the captions with their event ids, in order. Reports written before captions were hashed have none. */
  lines?: string;
  /** Present on the second memo, signed by the person who made the clip. */
  signed?: 'author';
}

/**
 * The memo for a clip. The keys are always in this order: a report that may
 * already be onchain is looked for by its exact text.
 */
export function memoFor(clip: ClipData, window: { from: number; to: number }): ReportMemo {
  return {
    app: 'oncomms',
    v: 1,
    pool: clip.pool.address,
    from: window.from,
    to: window.to,
    record: clip.hashes.record,
    events: clip.hashes.events,
    ...(clip.hashes.lines ? { lines: clip.hashes.lines } : {}),
  };
}

/** The author's memo: the report's memo, marked as signed by the person who made the clip. */
export function authorMemo(memo: ReportMemo): ReportMemo {
  return { ...memo, signed: 'author' };
}

/**
 * Why a memo read from the chain is not a report on this clip, or null when
 * it is one. `as` says which memo is expected: the site's report or the
 * author's signature. A clip made before captions were hashed has no caption
 * hash to compare, and its memo may not carry one.
 */
export function memoProblem(memo: ReportMemo, clip: Pick<ClipData, 'pool' | 'hashes'>, as: 'report' | 'author'): string | null {
  if (memo.app !== 'oncomms') return 'it is not an On Comms memo';
  if (as === 'author' && memo.signed !== 'author') return 'it is not marked as an author signature';
  if (as === 'report' && memo.signed !== undefined) return 'it is an author signature, not a match report';
  if (memo.record !== clip.hashes.record) return 'its trade record hash is not this clip’s';
  if (memo.events !== clip.hashes.events) return 'its event list hash is not this clip’s';
  if (memo.pool !== clip.pool.address) return 'it names another pool';
  if (memo.lines !== clip.hashes.lines) return clip.hashes.lines ? 'its caption hash is not this clip’s' : 'it carries a caption hash and this clip has none';
  return null;
}

export function cluster(): Cluster {
  return process.env.SOLANA_CLUSTER === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
}

export function rpcUrl(c: Cluster): string {
  if (c === 'mainnet-beta') return process.env.SOLANA_MAINNET_RPC_URL ?? 'https://api.mainnet-beta.solana.com';
  return process.env.SOLANA_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com';
}

/** How long one RPC request may take. */
const RPC_REQUEST_MS = 20_000;

/** A connection whose requests are cut off when the node stalls, instead of being waited on. */
function connect(c: Cluster): Connection {
  return new Connection(rpcUrl(c), {
    commitment: 'confirmed',
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(RPC_REQUEST_MS) }),
  });
}

/** The On Comms wallet, from ONCOMMS_WALLET_SECRET (base58 secret key). Null when not set. */
export function loadWallet(): Keypair | null {
  const secret = process.env.ONCOMMS_WALLET_SECRET;
  if (!secret) return null;
  return Keypair.fromSecretKey(bs58.decode(secret.trim()));
}

export function explorerUrl(ref: { cluster: Cluster; signature: string }): string {
  return `https://solscan.io/tx/${ref.signature}${ref.cluster === 'devnet' ? '?cluster=devnet' : ''}`;
}

/** Write the match report. Returns where it landed. */
export async function writeReport(memo: ReportMemo, wallet: Keypair, c: Cluster = cluster()): Promise<ReportRef> {
  const connection = connect(c);
  const instruction = new TransactionInstruction({
    programId: MEMO_PROGRAM,
    keys: [{ pubkey: wallet.publicKey, isSigner: true, isWritable: false }],
    data: Buffer.from(JSON.stringify(memo), 'utf8'),
  });
  const signature = await sendAndConfirmTransaction(connection, new Transaction().add(instruction), [wallet], { commitment: 'confirmed' });
  // A node can confirm a transaction a moment before it can return it: ask a few times for its slot and time.
  let tx = null;
  for (let attempt = 0; attempt < 4 && !tx; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * attempt));
    tx = await connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
  }
  return { cluster: c, signature, wallet: wallet.publicKey.toBase58(), slot: tx?.slot ?? 0, ...(tx?.blockTime ? { time: tx.blockTime } : {}) };
}

/**
 * Build the transaction a clip's author signs: the same memo as the match
 * report, marked as the author's, with the author as signer and fee payer.
 * Returned unsigned, base64, for the author's wallet to sign and send.
 */
export async function prepareAuthorTx(memo: ReportMemo, author: string, c: Cluster): Promise<string> {
  const connection = connect(c);
  const payer = new PublicKey(author);
  const instruction = new TransactionInstruction({
    programId: MEMO_PROGRAM,
    keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
    data: Buffer.from(JSON.stringify(authorMemo(memo)), 'utf8'),
  });
  const tx = new Transaction().add(instruction);
  tx.feePayer = payer;
  tx.recentBlockhash = (await connection.getLatestBlockhash('confirmed')).blockhash;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

export interface ReportOnChain {
  memo: ReportMemo;
  /** Wallets that signed the transaction. The first one paid for it. */
  signers: string[];
  /** The signers the memo instruction itself names: the memo program checks that each of them signed. */
  memoSigners: string[];
  slot: number;
  blockTime: number | null;
}

/**
 * Read a match report back from the chain. Throws if the transaction is not
 * one. A public node now and then answers that it has no such transaction
 * when it does: `tries` is how many times to ask before believing that.
 */
export async function readReport(ref: { cluster: Cluster; signature: string }, tries = 1): Promise<ReportOnChain> {
  const connection = connect(ref.cluster);
  let tx = null;
  for (let attempt = 0; attempt < tries && !tx; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1500 * attempt));
    tx = await connection.getTransaction(ref.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  }
  if (!tx) throw new Error(`Transaction ${ref.signature} was not found on ${ref.cluster}`);
  if (tx.meta?.err) throw new Error(`Transaction ${ref.signature} failed onchain`);
  const message = tx.transaction.message;
  const keys = message.getAccountKeys();
  const signers: string[] = [];
  for (let i = 0; i < message.header.numRequiredSignatures; i++) signers.push(keys.get(i)!.toBase58());
  let memo: ReportMemo | null = null;
  let memoSigners: string[] = [];
  for (const ix of message.compiledInstructions) {
    if (!keys.get(ix.programIdIndex)?.equals(MEMO_PROGRAM)) continue;
    try {
      const parsed = JSON.parse(Buffer.from(ix.data).toString('utf8')) as ReportMemo;
      if (parsed !== null && typeof parsed === 'object' && parsed.app === 'oncomms') {
        memo = parsed;
        memoSigners = ix.accountKeyIndexes.filter((i) => i < message.header.numRequiredSignatures).map((i) => keys.get(i)!.toBase58());
      }
    } catch {
      // Not our memo.
    }
  }
  if (!memo) throw new Error(`Transaction ${ref.signature} carries no On Comms match report`);
  // A node can return a transaction without its time: ask for the time of its slot before giving up on it.
  const blockTime = tx.blockTime ?? (await connection.getBlockTime(tx.slot).catch(() => null));
  return { memo, signers, memoSigners, slot: tx.slot, blockTime };
}

export interface TradeCheck {
  sig: string;
  ok: boolean;
  /** One entry per check, in a fixed order. */
  checks: { name: string; ok: boolean; detail: string }[];
}

interface RpcTokenBalance {
  /** Which of the transaction's accounts this balance is of. */
  accountIndex?: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { uiAmountString?: string };
}

interface RpcTransaction {
  blockTime: number | null;
  slot: number;
  meta: { err: unknown; preTokenBalances?: RpcTokenBalance[]; postTokenBalances?: RpcTokenBalance[] } | null;
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } };
}

/**
 * Fetch a transaction with a plain RPC call. The parsed encoding lists every
 * account, including those loaded from lookup tables, for all transaction versions.
 */
async function fetchTransaction(rpc: string, signature: string): Promise<RpcTransaction | null> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    let body: { result?: RpcTransaction | null; error?: { message: string } } | null = null;
    try {
      res = await fetch(rpc, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getTransaction',
          params: [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }],
        }),
        // A connection that stalls is cut off instead of being waited on.
        signal: AbortSignal.timeout(RPC_REQUEST_MS),
      });
      if (res.ok) body = (await res.json()) as { result?: RpcTransaction | null; error?: { message: string } };
    } catch (err) {
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      throw new Error(`Solana RPC could not be reached (network error): ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.status === 429 && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (!res.ok || !body) throw new Error(`Solana RPC answered ${res.status}`);
    if (body.error) throw new Error(`Solana RPC: ${body.error.message}`);
    // A public node now and then says it has no such transaction when it does: ask twice more before believing it.
    if (!body.result && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    return body.result ?? null;
  }
}

/**
 * Check one recorded trade against the transaction on Solana mainnet:
 * it succeeded, has the recorded block time, touches the pool, was sent by
 * the recorded wallet, and moved the recorded amount of the picked token out
 * of the pool (a buy) or into it (a sell). `vaults` are the pool's own token
 * accounts for the picked token, for pools whose vaults are not owned by the
 * pool address.
 */
export async function checkTrade(rpc: string, trade: Trade, pool: string, tokenMint: string, tradesInTx: Trade[], vaults: string[] = []): Promise<TradeCheck> {
  const tx = await fetchTransaction(rpc, trade.sig);
  if (!tx) return { sig: trade.sig, ok: false, checks: [{ name: 'found', ok: false, detail: 'transaction not found on mainnet' }] };
  const checks: TradeCheck['checks'] = [];
  checks.push({ name: 'succeeded', ok: !tx.meta?.err, detail: tx.meta?.err ? 'transaction failed' : 'no error' });
  checks.push({ name: 'block time', ok: tx.blockTime === trade.ts, detail: `chain ${tx.blockTime}, record ${trade.ts}` });

  const all = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  checks.push({ name: 'touches the pool', ok: all.includes(pool), detail: all.includes(pool) ? 'pool account is in the transaction' : 'pool account missing' });
  const signers = tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey);
  checks.push({ name: 'sender', ok: signers.includes(trade.wallet), detail: `signed by ${signers.map((k) => k.slice(0, 6) + '…').join(', ')}` });

  const balanceChange = (mine: (b: RpcTokenBalance) => boolean): number | null => {
    const of = (list: RpcTokenBalance[] | undefined): RpcTokenBalance[] => (list ?? []).filter((b) => b.mint === tokenMint && mine(b));
    const pre = of(tx.meta?.preTokenBalances);
    const post = of(tx.meta?.postTokenBalances);
    if (pre.length === 0 && post.length === 0) return null;
    const sum = (list: RpcTokenBalance[]): number => list.reduce((n, b) => n + Number(b.uiTokenAmount.uiAmountString ?? 0), 0);
    return sum(post) - sum(pre);
  };
  // What left the pool is what was bought. This holds even when the sender
  // passes the tokens on in the same transaction, as an arbitrage does.
  // The pool's tokens are in accounts owned by the pool, or, where the exchange's own authority owns them,
  // in the vaults the pool account names.
  const poolChange =
    balanceChange((b) => b.owner === pool) ?? (vaults.length > 0 ? balanceChange((b) => b.accountIndex !== undefined && vaults.includes(all[b.accountIndex] ?? '')) : null);
  const moved = poolChange !== null ? -poolChange : balanceChange((b) => b.owner === trade.wallet) ?? 0;
  const where = poolChange !== null ? "the pool's balance" : "the sender's balance";
  // The record may hold several swaps from this one transaction; their net is compared.
  checks.push(...amountChecks(moved, tradesInTx, where));

  return { sig: trade.sig, ok: checks.every((c) => c.ok), checks };
}

/** How far the chain may differ from the record, as a share of the tokens the recorded swaps moved. */
const AMOUNT_TOLERANCE = 0.001;

/**
 * Compare what a transaction moved on the chain (positive: out of the pool, a
 * buy) with the swaps the record holds for it. The allowed difference is a
 * share of everything those swaps moved, not of their net: a transaction that
 * buys and sells nearly the same amount leaves a small net, and the fees on
 * the full amounts would be a large share of it. For a transaction with one
 * swap the two are the same number.
 */
export function amountChecks(moved: number, tradesInTx: Pick<Trade, 'side' | 'tokenAmount'>[], where: string): TradeCheck['checks'] {
  const recorded = tradesInTx.reduce((n, t) => n + (t.side === 'buy' ? t.tokenAmount : -t.tokenAmount), 0);
  const gross = tradesInTx.reduce((n, t) => n + Math.abs(t.tokenAmount), 0);
  // Never zero, so a record of nothing still matches a balance that did not move.
  const limit = Math.max(AMOUNT_TOLERANCE * gross, 1e-9);
  const off = Math.abs(moved - recorded);
  // A net within the allowed difference has no direction to compare.
  const sameDirection = Math.sign(moved) === Math.sign(recorded) || Math.abs(recorded) <= limit;
  return [
    { name: 'direction', ok: sameDirection, detail: `${where} ${moved === 0 ? 'did not move' : moved > 0 ? 'says buy' : 'says sell'}, record says net ${recorded >= 0 ? 'buy' : 'sell'}` },
    { name: 'amount', ok: off <= limit, detail: `${where} moved ${moved}, record ${recorded}${tradesInTx.length > 1 ? ` net of ${tradesInTx.length} swaps moving ${gross}` : ''}` },
  ];
}
