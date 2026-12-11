/** One swap in the pool, always described from the picked token's side. */
export interface Trade {
  /** CoinGecko trade id. Unique even when one transaction holds several swaps. */
  id: string;
  /** Solana transaction signature. */
  sig: string;
  /** Block time, epoch seconds (UTC). */
  ts: number;
  block: number;
  /** Transaction sender. */
  wallet: string;
  /** buy = the sender received the picked token; sell = the sender gave it up. */
  side: 'buy' | 'sell';
  /** Amount of the picked token that moved. */
  tokenAmount: number;
  /** Trade size in USD. */
  usd: number;
  /** Price of the picked token in USD at this trade. */
  priceUsd: number;
  /** Flagged by CoinGecko as anomalous. Kept, never dropped. */
  anomalous: boolean;
}

export interface Candle {
  /** Candle open time, epoch seconds (UTC). */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  /** Volume in USD. */
  v: number;
}

export interface LiquidityEvent {
  sig: string;
  ts: number;
  wallet: string;
  /** burn = LP tokens destroyed with nothing withdrawn, so that liquidity stays in the pool. */
  kind: 'add' | 'remove' | 'burn';
  /** Value moved in USD. 0 for a burn. */
  usd: number;
  /** Where this event was read from. */
  source: 'coingecko' | 'rpc';
  /** RPC adds and removals: how much of the picked token entered or left the pool. */
  tokenAmount?: number;
  /** Burns: LP tokens destroyed. */
  lpAmount?: number;
  /** Burns: share of all LP tokens that existed just before, in percent, when it could be worked out. */
  lpSharePct?: number;
}

/**
 * Everything a clip is made from. It is stored, hashed, and is the only input
 * to the event detector.
 */
export interface TradeRecord {
  version: 1;
  /**
   * Which version of the event detector reads this record. Absent on records
   * made before versions existed: those are read with version 1, and adding
   * the field to them would change their hash.
   */
  detector?: 2;
  network: 'solana';
  pool: {
    address: string;
    name: string;
    dex: string;
    /** Pool creation time, epoch seconds, when known. */
    createdAt: number | null;
  };
  /** The picked token. Buys and sells are from its side. */
  token: { address: string; symbol: string };
  /** The other token in the pool. */
  counterToken: { address: string; symbol: string };
  /** The match window, epoch seconds, inclusive. */
  window: { from: number; to: number };
  /** Trades before `window.from` are lead-in: they set baselines only. */
  trades: Trade[];
  candles: Candle[];
  liquidity: LiquidityEvent[];
  /** Whether liquidity events were available for this pool and window. */
  liquidityCoverage: 'coingecko' | 'rpc' | 'none';
  source: {
    api: 'coingecko-pro' | 'coingecko-demo' | 'geckoterminal-public';
    fetchedAt: number;
    /** True when the window was shortened to keep every count a full count. */
    windowShortened: boolean;
    candleSeconds: number;
    /** How many seconds before the fetch the newest allowed window end was. Absent on older records, which could end at the fetch second. */
    liveMarginSeconds?: number;
  };
}

export type EventType =
  | 'kickoff'
  | 'crowd'
  | 'dominant_wallet'
  | 'big_buy'
  | 'big_sell'
  | 'new_high'
  | 'new_low'
  | 'buy_run'
  | 'sell_run'
  | 'pressure_flip'
  | 'liquidity_add'
  | 'liquidity_remove'
  | 'lp_burn'
  | 'comeback'
  | 'quiet'
  | 'full_time';

export interface MatchEvent {
  /** Stable id: type plus position among events of that type. */
  id: string;
  type: EventType;
  /** When it happened, epoch seconds (UTC). */
  ts: number;
  /** Transactions this event was derived from. */
  sigs: string[];
  /** The numbers a commentary line may use. Nothing else may be quoted. */
  data: Record<string, number | string | boolean>;
  /** 0-100, how much this moment matters in this match. */
  score: number;
}

export interface EventList {
  version: 1;
  /** The detector version that made this list. Absent means version 1. */
  detector?: 2;
  pool: string;
  token: { address: string; symbol: string };
  window: { from: number; to: number };
  /** SHA-256 of the canonical trade record this list was derived from. */
  recordHash: string;
  /** Every event found, in time order. */
  events: MatchEvent[];
  /** Ids of the events chosen for the clip, in time order. */
  selected: string[];
}
