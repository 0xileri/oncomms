/**
 * The match report: a clip's two hashes written to Solana in a memo
 * transaction, and the checks that read it and the trades back from the chain.
 */
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import type { ClipData, ReportRef } from './clip-types';
import type { Trade } from './types';

export type { ReportRef } from './clip-types';

export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export type Cluster = 'devnet' | 'mainnet-beta';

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
  /** Present on the second memo, signed by the person who made the clip. */
  signed?: 'author';
}

/** The memo for a clip. */
export function memoFor(clip: ClipData, window: { from: number; to: number }): ReportMemo {
  return { app: 'oncomms', v: 1, pool: clip.pool.address, from: window.from, to: window.to, record: clip.hashes.record, events: clip.hashes.events };
}

export function cluster(): Cluster {
  return process.env.SOLANA_CLUSTER === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
}

export function rpcUrl(c: Cluster): string {
  if (c === 'mainnet-beta') return process.env.SOLANA_MAINNET_RPC_URL ?? 'https://api.mainnet-beta.solana.com';
  return process.env.SOLANA_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com';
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
  const connection = new Connection(rpcUrl(c), 'confirmed');
  const instruction = new TransactionInstruction({
    programId: MEMO_PROGRAM,
    keys: [{ pubkey: wallet.publicKey, isSigner: true, isWritable: false }],
    data: Buffer.from(JSON.stringify(memo), 'utf8'),
  });
  const signature = await sendAndConfirmTransaction(connection, new Transaction().add(instruction), [wallet], { commitment: 'confirmed' });
  const tx = await connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  return { cluster: c, signature, wallet: wallet.publicKey.toBase58(), slot: tx?.slot ?? 0 };
}

/**
 * Build the transaction a clip's author signs: the same memo as the match
 * report, marked as the author's, with the author as signer and fee payer.
 * Returned unsigned, base64, for the author's wallet to sign and send.
 */
export async function prepareAuthorTx(memo: ReportMemo, author: string, c: Cluster): Promise<string> {
  const connection = new Connection(rpcUrl(c), 'confirmed');
  const payer = new PublicKey(author);
  const instruction = new TransactionInstruction({
    programId: MEMO_PROGRAM,
    keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
    data: Buffer.from(JSON.stringify({ ...memo, signed: 'author' } satisfies ReportMemo), 'utf8'),
  });
  const tx = new Transaction().add(instruction);
  tx.feePayer = payer;
  tx.recentBlockhash = (await connection.getLatestBlockhash('confirmed')).blockhash;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

export interface ReportOnChain {
  memo: ReportMemo;
  /** Wallets that signed the transaction. */
  signers: string[];
  slot: number;
  blockTime: number | null;
}

/** Read a match report back from the chain. Throws if the transaction is not one. */
export async function readReport(ref: { cluster: Cluster; signature: string }): Promise<ReportOnChain> {
  const connection = new Connection(rpcUrl(ref.cluster), 'confirmed');
  const tx = await connection.getTransaction(ref.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  if (!tx) throw new Error(`Transaction ${ref.signature} was not found on ${ref.cluster}`);
  if (tx.meta?.err) throw new Error(`Transaction ${ref.signature} failed onchain`);
  const message = tx.transaction.message;
  const keys = message.getAccountKeys();
  let memo: ReportMemo | null = null;
  for (const ix of message.compiledInstructions) {
    if (!keys.get(ix.programIdIndex)?.equals(MEMO_PROGRAM)) continue;
    try {
      const parsed = JSON.parse(Buffer.from(ix.data).toString('utf8')) as ReportMemo;
      if (parsed.app === 'oncomms') memo = parsed;
    } catch {
      // Not our memo.
    }
  }
  if (!memo) throw new Error(`Transaction ${ref.signature} carries no On Comms match report`);
  const signers: string[] = [];
  for (let i = 0; i < message.header.numRequiredSignatures; i++) signers.push(keys.get(i)!.toBase58());
  return { memo, signers, slot: tx.slot, blockTime: tx.blockTime ?? null };
}

export interface TradeCheck {
  sig: string;
  ok: boolean;
  /** One entry per check, in a fixed order. */
  checks: { name: string; ok: boolean; detail: string }[];
}

interface RpcTokenBalance {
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
    const res = await fetch(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getTransaction',
        params: [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }],
      }),
    });
    if (res.status === 429 && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`Solana RPC answered ${res.status}`);
    const body = (await res.json()) as { result?: RpcTransaction | null; error?: { message: string } };
    if (body.error) throw new Error(`Solana RPC: ${body.error.message}`);
    return body.result ?? null;
  }
}

/**
 * Check one recorded trade against the transaction on Solana mainnet:
 * it succeeded, has the recorded block time, touches the pool, was sent by
 * the recorded wallet, and moved the recorded amount of the picked token out
 * of the pool (a buy) or into it (a sell).
 */
export async function checkTrade(rpc: string, trade: Trade, pool: string, tokenMint: string, tradesInTx: Trade[]): Promise<TradeCheck> {
  const tx = await fetchTransaction(rpc, trade.sig);
  if (!tx) return { sig: trade.sig, ok: false, checks: [{ name: 'found', ok: false, detail: 'transaction not found on mainnet' }] };
  const checks: TradeCheck['checks'] = [];
  checks.push({ name: 'succeeded', ok: !tx.meta?.err, detail: tx.meta?.err ? 'transaction failed' : 'no error' });
  checks.push({ name: 'block time', ok: tx.blockTime === trade.ts, detail: `chain ${tx.blockTime}, record ${trade.ts}` });

  const all = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  checks.push({ name: 'touches the pool', ok: all.includes(pool), detail: all.includes(pool) ? 'pool account is in the transaction' : 'pool account missing' });
  const signers = tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey);
  checks.push({ name: 'sender', ok: signers.includes(trade.wallet), detail: `signed by ${signers.map((k) => k.slice(0, 6) + '…').join(', ')}` });

  // The record may hold several swaps from this one transaction; compare their net.
  const recorded = tradesInTx.reduce((n, t) => n + (t.side === 'buy' ? t.tokenAmount : -t.tokenAmount), 0);
  const change = (owner: string): number | null => {
    const of = (list: RpcTokenBalance[] | undefined): RpcTokenBalance[] => (list ?? []).filter((b) => b.mint === tokenMint && b.owner === owner);
    const pre = of(tx.meta?.preTokenBalances);
    const post = of(tx.meta?.postTokenBalances);
    if (pre.length === 0 && post.length === 0) return null;
    const sum = (list: RpcTokenBalance[]): number => list.reduce((n, b) => n + Number(b.uiTokenAmount.uiAmountString ?? 0), 0);
    return sum(post) - sum(pre);
  };
  // What left the pool is what was bought. This holds even when the sender
  // passes the tokens on in the same transaction, as an arbitrage does.
  const poolChange = change(pool);
  const moved = poolChange !== null ? -poolChange : change(trade.wallet) ?? 0;
  const where = poolChange !== null ? "the pool's balance" : "the sender's balance";
  const sameDirection = recorded === 0 ? Math.abs(moved) < 1e-9 : Math.sign(moved) === Math.sign(recorded);
  checks.push({ name: 'direction', ok: sameDirection, detail: `${where} says ${moved >= 0 ? 'buy' : 'sell'}, record says net ${recorded >= 0 ? 'buy' : 'sell'}` });
  const off = recorded === 0 ? 0 : Math.abs(moved - recorded) / Math.abs(recorded);
  checks.push({ name: 'amount', ok: off <= 0.001, detail: `${where} moved ${moved}, record ${recorded}` });

  return { sig: trade.sig, ok: checks.every((c) => c.ok), checks };
}
