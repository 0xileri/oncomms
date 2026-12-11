import { readFile } from 'node:fs/promises';
import type { TradeRecord } from '../core/types';
import { recordFile } from '../server/store';

/** What a clip's trade record holds and where each part came from. Shown on the clip page. */
export interface ClipFacts {
  api: TradeRecord['source']['api'];
  /** When the record was fetched, epoch seconds. */
  fetchedAt: number;
  /** Trades inside the match window. */
  trades: number;
  /** Earlier trades fetched only to set baselines. */
  leadInTrades: number;
  /** Trades CoinGecko marks as anomalous. They are kept in the record. */
  anomalous: number;
  candles: number;
  candleSeconds: number;
  liquidityCoverage: TradeRecord['liquidityCoverage'];
  /** Liquidity adds and removals reported by CoinGecko. */
  liquidityFromApi: number;
  /** Liquidity moves and LP burns read from Solana itself. */
  liquidityFromChain: number;
  windowShortened: boolean;
}

/** Counts from a trade record. */
export function factsOf(record: TradeRecord): ClipFacts {
  const inWindow = record.trades.filter((t) => t.ts >= record.window.from);
  return {
    api: record.source.api,
    fetchedAt: record.source.fetchedAt,
    trades: inWindow.length,
    leadInTrades: record.trades.length - inWindow.length,
    anomalous: inWindow.filter((t) => t.anomalous).length,
    candles: record.candles.length,
    candleSeconds: record.source.candleSeconds,
    liquidityCoverage: record.liquidityCoverage,
    liquidityFromApi: record.liquidity.filter((e) => e.source === 'coingecko').length,
    liquidityFromChain: record.liquidity.filter((e) => e.source === 'rpc').length,
    windowShortened: record.source.windowShortened,
  };
}

// A record never changes once it is written, so its counts are kept after the first read.
const g = globalThis as unknown as { __oncommsFacts?: Map<string, ClipFacts> };
const kept = (g.__oncommsFacts ??= new Map());

/** The counts for one clip, or null when its record is not on this server. */
export async function clipFacts(id: string): Promise<ClipFacts | null> {
  const hit = kept.get(id);
  if (hit) return hit;
  try {
    const file = await recordFile(id);
    if (!file) return null;
    const facts = factsOf(JSON.parse(await readFile(file, 'utf8')) as TradeRecord);
    if (kept.size >= 200) kept.clear();
    kept.set(id, facts);
    return facts;
  } catch {
    return null;
  }
}
