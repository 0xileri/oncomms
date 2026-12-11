import { sig } from './canonical';
import { CoinGeckoClient } from './coingecko';
import { DETECTOR_VERSION } from './detect';
import { readLiquidity } from './liquidity';
import { cmp, sortTrades } from './order';
import type { Candle, LiquidityEvent, Trade, TradeRecord } from './types';

export { sortTrades } from './order';

const NETWORK = 'solana';
/**
 * A window never ends closer to the fetch than this. The newest trades can
 * reach the API a little after they happen, and a window that ended at the
 * fetch second would state its totals as complete while some were missing.
 */
const LIVE_MARGIN_SECONDS = 60;
/** Most pages of liquidity events to read while looking for the window. */
const MAX_LIQUIDITY_PAGES = 60;
const MAX_SYMBOL_LENGTH = 12;

/**
 * A symbol as it is shown, spoken and given to the script model. The token's
 * creator chooses it, so it is cut down to a short plain name: letters,
 * digits and "$ . _ -". When nothing usable is left, the start of the mint
 * address stands in.
 */
export function cleanSymbol(raw: string | undefined, address: string): string {
  const kept = (raw ?? '').normalize('NFKC').replace(/[^A-Za-z0-9$._-]/g, '').slice(0, MAX_SYMBOL_LENGTH);
  return /[A-Za-z0-9]/.test(kept) ? kept : address.slice(0, 4);
}
/** DEXs whose pools CoinGecko's liquidity_events endpoint covers on Solana. */
const LIQUIDITY_DEX = /pumpswap|damm[-_ ]?v2/i;
/** liquidity_events history starts here (May 2026). */
const LIQUIDITY_HISTORY_FROM = Date.UTC(2026, 4, 1) / 1000;

export interface RecordOptions {
  /** Pool address. Give this or `token`. */
  pool?: string;
  /** Token mint. Resolved to its most liquid pool when `pool` is not given. */
  token?: string;
  /** Window end, epoch seconds. Defaults to now. */
  to?: number;
  /** Window start, epoch seconds. Defaults to `to - minutes * 60`. */
  from?: number;
  minutes?: number;
  /** How long the RPC read may take, in milliseconds. */
  rpcTimeoutMs?: number;
  /** Solana mainnet RPC. When given, liquidity moves the API does not cover, and LP burns, are read from it. */
  rpc?: string;
  /** Extra history before the window, used only for baselines. */
  leadInSeconds?: number;
  /** Most trades to fetch. Beyond it the window is shortened, never sampled. */
  maxTrades?: number;
  now?: number;
}

interface RawTradeAttrs {
  block_number: number;
  block_timestamp: string;
  tx_hash: string;
  tx_from_address: string;
  kind: string;
  from_token_address: string;
  to_token_address: string;
  from_token_amount: string;
  to_token_amount: string;
  price_from_in_usd: string;
  price_to_in_usd: string;
  volume_in_usd: string;
  is_anomalous?: boolean;
}
interface RawTrade {
  id: string;
  attributes: RawTradeAttrs;
}

/**
 * Turn a raw API trade into a Trade described from the picked token's side.
 * The API's own `kind` is relative to the pool's base token, so it is ignored
 * and the side is read from which way the picked token moved.
 */
export function normaliseTrade(raw: RawTrade, tokenAddress: string): Trade | null {
  const a = raw.attributes;
  let side: 'buy' | 'sell';
  let tokenAmount: number;
  let priceUsd: number;
  if (a.to_token_address === tokenAddress) {
    side = 'buy';
    tokenAmount = Number(a.to_token_amount);
    priceUsd = Number(a.price_to_in_usd);
  } else if (a.from_token_address === tokenAddress) {
    side = 'sell';
    tokenAmount = Number(a.from_token_amount);
    priceUsd = Number(a.price_from_in_usd);
  } else {
    return null;
  }
  const ts = Math.floor(Date.parse(a.block_timestamp) / 1000);
  const usd = Number(a.volume_in_usd);
  if (!Number.isFinite(ts) || !Number.isFinite(usd) || !Number.isFinite(priceUsd)) return null;
  // An empty or missing price reads as 0. A trade with no price cannot be
  // placed on the chart, and a move measured from it is not a number at all.
  if (!(priceUsd > 0) || usd < 0) return null;
  return {
    id: raw.id,
    sig: a.tx_hash,
    ts,
    block: a.block_number,
    wallet: a.tx_from_address,
    side,
    tokenAmount: sig(tokenAmount),
    usd: sig(usd),
    priceUsd: sig(priceUsd),
    anomalous: a.is_anomalous === true,
  };
}

function stripNetwork(id: string): string {
  return id.startsWith(NETWORK + '_') ? id.slice(NETWORK.length + 1) : id;
}

/** Smallest candle size that fits the window in one 1000-candle request. */
function pickCandle(windowSeconds: number, allowSeconds: boolean): { timeframe: string; aggregate: number; seconds: number } {
  const ladder = [
    ...(allowSeconds ? [{ timeframe: 'second', aggregate: 15, seconds: 15 }] : []),
    { timeframe: 'minute', aggregate: 1, seconds: 60 },
    { timeframe: 'minute', aggregate: 5, seconds: 300 },
    { timeframe: 'minute', aggregate: 15, seconds: 900 },
    { timeframe: 'hour', aggregate: 1, seconds: 3600 },
    { timeframe: 'hour', aggregate: 4, seconds: 14400 },
  ];
  for (const c of ladder) {
    const count = windowSeconds / c.seconds;
    if (count <= 1000 && (c.seconds > 15 || count >= 20)) return c;
  }
  return ladder[ladder.length - 1]!;
}

export async function buildRecord(client: CoinGeckoClient, opts: RecordOptions): Promise<TradeRecord> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const maxTrades = opts.maxTrades ?? 6000;
  const leadIn = opts.leadInSeconds ?? 3600;

  // 1. Resolve the pool.
  let poolAddress = opts.pool;
  if (!poolAddress) {
    if (!opts.token) throw new Error('Give a pool or a token');
    const pools = await client.get<{ data: { attributes: { address: string; reserve_in_usd: string } }[] }>(
      `/networks/${NETWORK}/tokens/${opts.token}/pools`,
      { page: 1 },
    );
    const best = [...pools.data].sort(
      (a, b) => Number(b.attributes.reserve_in_usd ?? 0) - Number(a.attributes.reserve_in_usd ?? 0),
    )[0];
    if (!best) throw new Error(`No pool found for token ${opts.token}`);
    poolAddress = best.attributes.address;
  }

  // 2. Pool info.
  const info = await client.get<{
    data: {
      attributes: { address: string; name: string; pool_created_at: string | null };
      relationships: {
        base_token: { data: { id: string } };
        quote_token: { data: { id: string } };
        dex: { data: { id: string } };
      };
    };
  }>(`/networks/${NETWORK}/pools/${poolAddress}`);
  const baseAddr = stripNetwork(info.data.relationships.base_token.data.id);
  const quoteAddr = stripNetwork(info.data.relationships.quote_token.data.id);
  const tokenAddr = opts.token ?? baseAddr;
  if (tokenAddr !== baseAddr && tokenAddr !== quoteAddr) {
    throw new Error(`Token ${tokenAddr} is not in pool ${poolAddress}`);
  }
  const counterAddr = tokenAddr === baseAddr ? quoteAddr : baseAddr;
  const dex = info.data.relationships.dex.data.id;
  const createdAt = info.data.attributes.pool_created_at
    ? Math.floor(Date.parse(info.data.attributes.pool_created_at) / 1000)
    : null;

  // 3. Window.
  const newestEnd = now - LIVE_MARGIN_SECONDS;
  let to = Math.min(opts.to ?? newestEnd, newestEnd);
  let from = opts.from ?? to - (opts.minutes ?? 30) * 60;
  if (from >= to) throw new Error('Window start must be before its end');
  let windowShortened = false;

  // 4. Trades. `coveredFrom` is the earliest second for which we hold every trade.
  const raw: RawTrade[] = [];
  let coveredFrom: number;
  let capped = false;
  if (client.hasAnalystEndpoints) {
    const wantFrom = from - leadIn;
    let cursor: string | undefined;
    do {
      const page = await client.get<{ data: RawTrade[]; meta?: { next_cursor?: string | null } }>(
        `/networks/${NETWORK}/pools/${poolAddress}/trades/range`,
        { from: wantFrom, to, include_anomalous: true, per_page: 300, cursor },
      );
      raw.push(...page.data);
      cursor = page.meta?.next_cursor ?? undefined;
      if (raw.length >= maxTrades && cursor) {
        capped = true;
        break;
      }
    } while (cursor);
    coveredFrom = wantFrom;
  } else {
    // Public and Demo access: the most recent 300 trades of the last 24 hours.
    let page: { data: RawTrade[] };
    try {
      page = await client.get(`/networks/${NETWORK}/pools/${poolAddress}/trades`, { include_anomalous: true });
    } catch {
      page = await client.get(`/networks/${NETWORK}/pools/${poolAddress}/trades`);
    }
    raw.push(...page.data);
    capped = page.data.length >= 300;
    coveredFrom = now - 86400;
  }

  let trades = raw
    .map((r) => normaliseTrade(r, tokenAddr))
    .filter((t): t is Trade => t !== null);
  // Drop duplicates (pages can overlap) and anything after the window.
  const seen = new Set<string>();
  trades = sortTrades(trades).filter((t) => {
    if (seen.has(t.id) || t.ts > to) return false;
    seen.add(t.id);
    return true;
  });

  if (capped && trades.length > 0) {
    // The fetch stopped at a limit. Which end was cut depends on the order the
    // API returned pages in, so read it from the data.
    const firstTs = Math.floor(Date.parse(raw[0]!.attributes.block_timestamp) / 1000);
    const lastTs = Math.floor(Date.parse(raw[raw.length - 1]!.attributes.block_timestamp) / 1000);
    if (firstTs >= lastTs) {
      // Newest first: the oldest second we hold may be incomplete. Drop it.
      const oldest = trades[0]!.ts;
      trades = trades.filter((t) => t.ts > oldest);
      coveredFrom = oldest + 1;
    } else {
      // Oldest first: the newest second may be incomplete. Cut the window end.
      const newest = trades[trades.length - 1]!.ts;
      trades = trades.filter((t) => t.ts < newest);
      to = newest - 1;
      windowShortened = true;
    }
  }
  if (from < coveredFrom) {
    from = coveredFrom;
    windowShortened = true;
  }
  if (from >= to) throw new Error('No complete trade history is available for this window');
  trades = trades.filter((t) => t.ts >= Math.max(coveredFrom, from - leadIn));

  // 5. Candles, priced in USD for the picked token.
  const candle = pickCandle(to - from, client.hasAnalystEndpoints);
  const ohlcv = await client.get<{
    data: { attributes: { ohlcv_list: number[][] } };
    meta?: { base?: { symbol: string; address: string }; quote?: { symbol: string; address: string } };
  }>(`/networks/${NETWORK}/pools/${poolAddress}/ohlcv/${candle.timeframe}`, {
    aggregate: candle.aggregate,
    limit: 1000,
    before_timestamp: to,
    currency: 'usd',
    token: tokenAddr === baseAddr ? 'base' : 'quote',
  });
  const candles: Candle[] = ohlcv.data.attributes.ohlcv_list
    .map((c) => ({ t: c[0]!, o: sig(c[1]!), h: sig(c[2]!), l: sig(c[3]!), c: sig(c[4]!), v: sig(c[5]!) }))
    .filter((c) => c.t >= from - candle.seconds && c.t <= to)
    .sort((a, b) => a.t - b.t);
  const symbolOf = (addr: string): string => {
    if (ohlcv.meta?.base?.address === addr) return ohlcv.meta.base.symbol;
    if (ohlcv.meta?.quote?.address === addr) return ohlcv.meta.quote.symbol;
    const parts = info.data.attributes.name.split('/').map((s) => s.trim());
    return (addr === baseAddr ? parts[0] : parts[1]) ?? addr.slice(0, 4);
  };

  // 6. Liquidity events, where the endpoint covers this pool and window.
  const liquidity: LiquidityEvent[] = [];
  let liquidityCoverage: TradeRecord['liquidityCoverage'] = 'none';
  if (client.hasAnalystEndpoints && LIQUIDITY_DEX.test(dex) && from >= LIQUIDITY_HISTORY_FROM) {
    liquidityCoverage = 'coingecko';
    let cursor: string | undefined;
    let pages = 0;
    // The list comes newest first. It is complete for the window once a page
    // lies wholly before the window, or the list runs out.
    let complete = false;
    let unreadable = false;
    for (;;) {
      const page = await client.get<{
        data: { attributes: { tx_hash: string; tx_from_address: string; block_timestamp: string; kind: string; volume_in_usd: string } }[];
        meta?: { next_cursor?: string | null };
      }>(`/networks/${NETWORK}/pools/${poolAddress}/liquidity_events`, { per_page: 50, cursor });
      let anyInOrAfter = false;
      for (const e of page.data) {
        const ts = Math.floor(Date.parse(e.attributes.block_timestamp) / 1000);
        // An event with no readable time might belong to the window: keep paging.
        if (ts >= from || !Number.isFinite(ts)) anyInOrAfter = true;
        if (!Number.isFinite(ts)) unreadable = true;
        if (ts < from || ts > to) continue;
        if (e.attributes.kind !== 'add' && e.attributes.kind !== 'remove') continue;
        liquidity.push({
          sig: e.attributes.tx_hash,
          ts,
          wallet: e.attributes.tx_from_address,
          kind: e.attributes.kind,
          usd: sig(Number(e.attributes.volume_in_usd)),
          source: 'coingecko',
        });
      }
      cursor = page.meta?.next_cursor ?? undefined;
      pages++;
      if (!cursor || !anyInOrAfter) {
        complete = true;
        break;
      }
      if (pages >= MAX_LIQUIDITY_PAGES) break;
    }
    // Stopped at the page limit before reaching the window's start, or an
    // event could not be placed in time: a partial list is not coverage. The
    // record says "none" unless Solana itself can supply the events below.
    if (!complete || unreadable) {
      liquidity.length = 0;
      liquidityCoverage = 'none';
    }
  }

  // 7. From Solana itself: LP burns for every pool, and adds and removals
  // where the API has none. A pool with no LP token, or an RPC that does not
  // answer in time, leaves the record as it is.
  if (opts.rpc) {
    try {
      const read = await readLiquidity(opts.rpc, { pool: poolAddress, tokenMint: tokenAddr, counterMint: counterAddr, from, to, trades, timeoutMs: opts.rpcTimeoutMs });
      if (read.covered) {
        const fromApi = liquidityCoverage === 'coingecko';
        liquidity.push(...read.events.filter((e) => e.kind === 'burn' || !fromApi));
        if (!fromApi) liquidityCoverage = 'rpc';
      }
    } catch {
      // Not covered this time.
    }
  }
  liquidity.sort((a, b) => a.ts - b.ts || cmp(a.sig, b.sig) || cmp(a.kind, b.kind) || a.usd - b.usd);

  return {
    version: 1,
    detector: DETECTOR_VERSION,
    network: NETWORK,
    pool: { address: poolAddress, name: info.data.attributes.name, dex, createdAt },
    token: { address: tokenAddr, symbol: cleanSymbol(symbolOf(tokenAddr), tokenAddr) },
    counterToken: { address: counterAddr, symbol: cleanSymbol(symbolOf(counterAddr), counterAddr) },
    window: { from, to },
    trades,
    candles,
    liquidity,
    liquidityCoverage,
    source: { api: client.mode, fetchedAt: now, windowShortened, candleSeconds: candle.seconds, liveMarginSeconds: LIVE_MARGIN_SECONDS },
  };
}
