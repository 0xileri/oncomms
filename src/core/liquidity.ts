/**
 * Liquidity moves and LP burns, read from Solana itself.
 *
 * CoinGecko's liquidity_events endpoint covers some DEXs only, and it does not
 * report LP burns. For a pool that issues an LP token, the token's own history
 * holds every add (LP minted), every removal (LP burned, tokens paid out) and
 * every burn with nothing paid out. This module finds the pool's LP mint and
 * vaults from the pool account, lists the LP mint's transactions inside the
 * window, and classifies each one by what it did to the LP supply and to the
 * pool's two vaults.
 *
 * Pools with no LP token (concentrated-liquidity pools, where a position is an
 * NFT) are not covered: the result says so and no event is made up.
 */
import bs58 from 'bs58';
import { cmp, middleTrade, sortTrades, toBlocks, withoutPriceOutliers } from './order';
import type { LiquidityEvent, Trade } from './types';

/** Limits that keep a clip fast. When one is hit, the result is "not covered", never a partial list. */
const MAX_PAGES = 6;
const MAX_TRANSACTIONS = 60;
const MAX_NEWER_FOR_SHARE = 25;

interface ParsedInstruction {
  program?: string;
  programId?: string;
  parsed?: { type?: string; info?: { mint?: string; amount?: string; tokenAmount?: { amount: string } } };
}

interface TokenBalance {
  accountIndex: number;
  mint: string;
  uiTokenAmount: { amount: string; decimals: number };
}

interface RpcTx {
  slot: number;
  blockTime: number | null;
  meta: {
    err: unknown;
    preTokenBalances?: TokenBalance[];
    postTokenBalances?: TokenBalance[];
    innerInstructions?: { instructions: ParsedInstruction[] }[];
  } | null;
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[]; instructions: ParsedInstruction[] } };
}

interface SignatureInfo {
  signature: string;
  slot: number;
  blockTime: number | null;
  err: unknown;
}

/** No single RPC request may take longer than this. */
const RPC_REQUEST_MS = 15_000;
/** How many times a request that failed on the network is sent again. */
const RPC_NETWORK_RETRIES = 2;

/**
 * One JSON-RPC call. `deadline` is a wall-clock time in milliseconds: the
 * call, its waits and its retries all end by then, and a connection that
 * stalls is cut off instead of being waited on.
 */
export async function rpcCall<T>(rpc: string, method: string, params: unknown[], deadline = Infinity, fetchImpl: typeof fetch = fetch): Promise<T> {
  let networkErrors = 0;
  for (let attempt = 0; ; attempt++) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('Solana RPC took too long');
    let res: Response;
    let body: { result?: T; error?: { message: string } } | null = null;
    try {
      res = await fetchImpl(rpc, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(Math.min(RPC_REQUEST_MS, left)),
      });
      // The body is read here so a stall while it downloads is cut off too.
      if (res.ok) body = (await res.json()) as { result?: T; error?: { message: string } };
    } catch (err) {
      if (Date.now() >= deadline) throw new Error('Solana RPC took too long');
      if (networkErrors >= RPC_NETWORK_RETRIES) {
        throw new Error(`Solana RPC could not be reached (network error): ${err instanceof Error ? err.message : String(err)}`);
      }
      networkErrors++;
      await new Promise((r) => setTimeout(r, Math.min(500 * networkErrors, Math.max(0, deadline - Date.now()))));
      continue;
    }
    // The public RPC limits requests per 10 seconds: wait and try again.
    if (res.status === 429 && attempt < 9) {
      await new Promise((r) => setTimeout(r, Math.min(700 * (attempt + 1), Math.max(0, deadline - Date.now()))));
      continue;
    }
    if (!res.ok || !body) throw new Error(`Solana RPC answered ${res.status}`);
    if (body.error) throw new Error(`Solana RPC: ${body.error.message}`);
    return body.result as T;
  }
}

export interface PoolAccounts {
  lpMint: string;
  lpDecimals: number;
  /** The pool's token accounts for the picked token and for the other token. */
  tokenVaults: string[];
  counterVaults: string[];
}

interface PoolScan {
  mints: { address: string; decimals: number; authority: string | null }[];
  vaults: { address: string; mint: string; owner: string }[];
}

/**
 * Look up every address stored in the pool account: the token accounts among
 * them that hold one of the pool's two tokens (its vaults), and the mints.
 * Null when the pool account does not exist.
 */
async function scanPool(rpc: string, pool: string, tokenMint: string, counterMint: string, deadline: number): Promise<PoolScan | null> {
  const account = await rpcCall<{ value: { data: [string, string] } | null }>(rpc, 'getAccountInfo', [pool, { encoding: 'base64' }], deadline);
  if (!account.value) return null;
  const data = Buffer.from(account.value.data[0], 'base64').subarray(0, 1400);
  const skip = new Set([tokenMint, counterMint, pool]);
  const candidates = new Set<string>();
  for (let at = 0; at + 32 <= data.length; at++) {
    const slice = data.subarray(at, at + 32);
    // An address is 32 bytes that look random: skip runs of zeros and padding.
    let zeros = 0;
    for (const b of slice) if (b === 0) zeros++;
    if (zeros > 6) continue;
    const address = bs58.encode(slice);
    if (!skip.has(address)) candidates.add(address);
  }

  interface Parsed {
    type?: string;
    info?: { mint?: string; owner?: string; decimals?: number; mintAuthority?: string | null };
  }
  const list = [...candidates];
  const mints: { address: string; decimals: number; authority: string | null }[] = [];
  const vaults: { address: string; mint: string; owner: string }[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    const got = await rpcCall<{ value: ({ data: { parsed?: Parsed } | unknown } | null)[] }>(rpc, 'getMultipleAccounts', [chunk, { encoding: 'jsonParsed' }], deadline);
    got.value.forEach((entry, n) => {
      const parsed = (entry?.data as { parsed?: Parsed } | undefined)?.parsed;
      if (!parsed?.info) return;
      if (parsed.type === 'mint') mints.push({ address: chunk[n]!, decimals: parsed.info.decimals ?? 0, authority: parsed.info.mintAuthority ?? null });
      if (parsed.type === 'account' && (parsed.info.mint === tokenMint || parsed.info.mint === counterMint)) {
        vaults.push({ address: chunk[n]!, mint: parsed.info.mint, owner: parsed.info.owner ?? '' });
      }
    });
  }
  return { mints, vaults };
}

/**
 * The pool's token accounts for the picked token, as stored in the pool
 * account. Empty when none is stored there. These hold the pool's tokens
 * whoever owns them: on some exchanges the owner is the exchange's own
 * authority, not the pool address.
 */
export async function findTokenVaults(rpc: string, pool: string, tokenMint: string, counterMint: string, deadline = Infinity): Promise<string[]> {
  const scan = await scanPool(rpc, pool, tokenMint, counterMint, deadline);
  return scan ? scan.vaults.filter((v) => v.mint === tokenMint).map((v) => v.address) : [];
}

/**
 * Find the pool's LP mint and vaults. Every address stored in the pool account
 * is looked up: a token account holding one of the pool's two tokens is a
 * vault, and a mint whose mint authority is the pool or the vaults' owner is
 * the LP mint. Returns null when the pool has no LP token.
 */
export async function findPoolAccounts(rpc: string, pool: string, tokenMint: string, counterMint: string, deadline = Infinity): Promise<PoolAccounts | null> {
  const scan = await scanPool(rpc, pool, tokenMint, counterMint, deadline);
  if (!scan) return null;
  const { mints, vaults } = scan;
  const tokenVaults = vaults.filter((v) => v.mint === tokenMint).map((v) => v.address);
  const counterVaults = vaults.filter((v) => v.mint === counterMint).map((v) => v.address);
  if (tokenVaults.length === 0 || counterVaults.length === 0) return null;
  const owners = new Set([pool, ...vaults.map((v) => v.owner)]);
  const lp = mints.filter((m) => m.authority !== null && owners.has(m.authority));
  if (lp.length !== 1) return null;
  return { lpMint: lp[0]!.address, lpDecimals: lp[0]!.decimals, tokenVaults, counterVaults };
}

const TOKEN_PROGRAMS = new Set(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']);

/** What one transaction did to the LP supply and to the pool's vaults. */
export interface LpEffect {
  /** LP tokens minted and burned, in whole tokens. */
  minted: number;
  burned: number;
  /** Change in the pool's balance of each token, in whole tokens. */
  tokenChange: number;
  counterChange: number;
  kind: LiquidityEvent['kind'] | null;
  wallet: string;
}

export function lpEffect(tx: RpcTx, accounts: PoolAccounts): LpEffect {
  let minted = 0n;
  let burned = 0n;
  const all = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((i) => i.instructions)];
  for (const ix of all) {
    if (ix.program !== 'spl-token' && !TOKEN_PROGRAMS.has(ix.programId ?? '')) continue;
    const info = ix.parsed?.info;
    if (!info || info.mint !== accounts.lpMint) continue;
    const amount = BigInt(info.amount ?? info.tokenAmount?.amount ?? '0');
    if (ix.parsed?.type === 'mintTo' || ix.parsed?.type === 'mintToChecked') minted += amount;
    if (ix.parsed?.type === 'burn' || ix.parsed?.type === 'burnChecked') burned += amount;
  }
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  const change = (vaults: string[]): number => {
    const total = (balances: TokenBalance[] | undefined): number =>
      (balances ?? []).filter((b) => vaults.includes(keys[b.accountIndex] ?? '')).reduce((n, b) => n + Number(b.uiTokenAmount.amount) / 10 ** b.uiTokenAmount.decimals, 0);
    return total(tx.meta?.postTokenBalances) - total(tx.meta?.preTokenBalances);
  };
  const tokenChange = change(accounts.tokenVaults);
  const counterChange = change(accounts.counterVaults);
  let kind: LpEffect['kind'] = null;
  if (minted > 0n && burned === 0n && tokenChange > 0 && counterChange > 0) kind = 'add';
  else if (burned > 0n && minted === 0n && tokenChange < 0 && counterChange < 0) kind = 'remove';
  else if (burned > 0n && minted === 0n && tokenChange === 0 && counterChange === 0) kind = 'burn';
  const scale = 10 ** accounts.lpDecimals;
  return {
    minted: Number(minted) / scale,
    burned: Number(burned) / scale,
    tokenChange,
    counterChange,
    kind,
    wallet: tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey ?? '',
  };
}

export async function fetchParsedTransaction(rpc: string, signature: string, deadline = Infinity): Promise<RpcTx | null> {
  return rpcCall<RpcTx | null>(rpc, 'getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }], deadline);
}

/** Round to 6 significant figures, as the rest of the record does. */
const sig6 = (n: number): number => (n === 0 ? 0 : Number(n.toPrecision(6)));

export interface LiquidityRead {
  covered: boolean;
  /** Why the pool is not covered, when it is not. */
  reason?: string;
  lpMint?: string;
  events: LiquidityEvent[];
}

export interface LiquidityOptions {
  pool: string;
  tokenMint: string;
  counterMint: string;
  from: number;
  to: number;
  /** The record's trades, oldest first. They price the token side of each move. */
  trades: Trade[];
  /** Give up after this many milliseconds. */
  timeoutMs?: number;
}

/**
 * The token's price just before a given second, for valuing a liquidity move.
 *
 * Only prices the rest of the pipeline would quote are used: trades flagged
 * as anomalous and single prints no nearby trade agrees with are left out.
 * The price is the middle price of the last block that ended before the
 * move's second. Trades in the move's own second are not used, because there
 * is no telling which of them came before it; a move itself shifts the price.
 * When no trade precedes the move, the first priced block stands in.
 */
export function pricer(trades: Trade[]): (ts: number) => number {
  const clean = sortTrades(trades).filter((t) => !t.anomalous);
  const blocks = toBlocks(withoutPriceOutliers(clean)).map((b) => ({ ts: b.ts, price: middleTrade(b.trades).priceUsd }));
  return (ts: number): number => {
    let price = blocks[0]?.price ?? 0;
    for (const b of blocks) {
      if (b.ts >= ts) break;
      price = b.price;
    }
    return price;
  };
}

/**
 * Read liquidity adds, removals and LP burns for a pool and window from the
 * LP mint's transaction history.
 *
 * USD value of an add or a removal: the picked token's side at the price just
 * before it (see `pricer`), times two, because a deposit to these pools is
 * always equal value on both sides.
 */
export async function readLiquidity(rpc: string, opts: LiquidityOptions): Promise<LiquidityRead> {
  const deadline = Date.now() + (opts.timeoutMs ?? 20_000);
  const accounts = await findPoolAccounts(rpc, opts.pool, opts.tokenMint, opts.counterMint, deadline);
  if (!accounts) return { covered: false, reason: 'the pool has no LP token', events: [] };

  // The LP mint's history, newest first, back to the start of the window.
  const supply = await rpcCall<{ context: { slot: number }; value: { amount: string } }>(rpc, 'getTokenSupply', [accounts.lpMint, { commitment: 'confirmed' }], deadline);
  const history: SignatureInfo[] = [];
  let before: string | undefined;
  let reachedStart = false;
  for (let page = 0; page < MAX_PAGES && !reachedStart; page++) {
    const got = await rpcCall<SignatureInfo[]>(rpc, 'getSignaturesForAddress', [accounts.lpMint, { limit: 1000, before, commitment: 'confirmed' }], deadline);
    for (const s of got) {
      if ((s.blockTime ?? 0) < opts.from) {
        reachedStart = true;
        break;
      }
      if (!s.err) history.push(s);
    }
    if (got.length < 1000) reachedStart = true;
    before = got.at(-1)?.signature;
  }
  if (!reachedStart) return { covered: false, reason: 'the LP token has too much history after this window to read quickly', lpMint: accounts.lpMint, events: [] };

  const inWindow = history.filter((s) => (s.blockTime ?? 0) <= opts.to);
  const newer = history.filter((s) => (s.blockTime ?? 0) > opts.to);
  if (inWindow.length > MAX_TRANSACTIONS) return { covered: false, reason: `${inWindow.length} LP token transactions in the window, more than can be read quickly`, lpMint: accounts.lpMint, events: [] };

  const effects = new Map<string, LpEffect>();
  const load = async (list: SignatureInfo[]): Promise<void> => {
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < list.length) {
        const s = list[next++]!;
        const tx = await fetchParsedTransaction(rpc, s.signature, deadline);
        if (tx && !tx.meta?.err) effects.set(s.signature, lpEffect(tx, accounts));
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  };
  await load(inWindow);

  // LP supply just before each burn, worked back from the supply now. Only
  // when everything since the window can be read too.
  const scale = 10 ** accounts.lpDecimals;
  const supplyBefore = new Map<string, number>();
  if (inWindow.some((s) => effects.get(s.signature)?.kind === 'burn') && newer.length <= MAX_NEWER_FOR_SHARE) {
    await load(newer);
    let running = Number(supply.value.amount) / scale;
    for (const s of history) {
      const e = effects.get(s.signature);
      if (!e) {
        running = NaN;
        break;
      }
      // Transactions after the supply was read are not in it yet.
      if (s.slot <= supply.context.slot) running += e.burned - e.minted;
      supplyBefore.set(s.signature, running);
    }
  }

  const priceAt = pricer(opts.trades);

  const events: LiquidityEvent[] = [];
  for (const s of inWindow) {
    const e = effects.get(s.signature);
    if (!e?.kind || s.blockTime === null) continue;
    if (e.kind === 'burn') {
      const total = supplyBefore.get(s.signature);
      const event: LiquidityEvent = { sig: s.signature, ts: s.blockTime, wallet: e.wallet, kind: 'burn', usd: 0, source: 'rpc', lpAmount: sig6(e.burned) };
      if (total !== undefined && Number.isFinite(total) && total > 0) event.lpSharePct = Math.round((e.burned / total) * 1000) / 10;
      events.push(event);
    } else {
      const tokenAmount = sig6(Math.abs(e.tokenChange));
      events.push({ sig: s.signature, ts: s.blockTime, wallet: e.wallet, kind: e.kind, usd: sig6(2 * tokenAmount * priceAt(s.blockTime)), source: 'rpc', tokenAmount });
    }
  }
  events.sort((a, b) => a.ts - b.ts || cmp(a.sig, b.sig));
  return { covered: true, lpMint: accounts.lpMint, events };
}

export interface LiquidityCheck {
  sig: string;
  ok: boolean;
  detail: string;
}

/** Check one recorded RPC liquidity event against its transaction on Solana. */
export async function checkLiquidity(rpc: string, event: LiquidityEvent, accounts: PoolAccounts): Promise<LiquidityCheck> {
  const tx = await fetchParsedTransaction(rpc, event.sig);
  if (!tx || tx.meta?.err) return { sig: event.sig, ok: false, detail: 'transaction not found or failed' };
  const e = lpEffect(tx, accounts);
  if (tx.blockTime !== event.ts) return { sig: event.sig, ok: false, detail: `block time is ${tx.blockTime}, record says ${event.ts}` };
  if (e.kind !== event.kind) return { sig: event.sig, ok: false, detail: `chain says ${e.kind ?? 'no liquidity move'}, record says ${event.kind}` };
  if (event.kind === 'burn') {
    const ok = sig6(e.burned) === event.lpAmount;
    return { sig: event.sig, ok, detail: `${e.burned} LP tokens burned, nothing left the pool` };
  }
  // An event from the API carries a USD value only, so its kind and time are what is compared.
  const ok = event.tokenAmount === undefined || sig6(Math.abs(e.tokenChange)) === event.tokenAmount;
  return { sig: event.sig, ok, detail: `pool balance changed by ${e.tokenChange}, LP ${event.kind === 'add' ? 'minted ' + e.minted : 'burned ' + e.burned}` };
}
