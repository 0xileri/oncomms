import type { EventList, MatchEvent } from './types';

export function utc(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

function short(addr: string): string {
  return addr.length > 10 ? addr.slice(0, 4) + '…' + addr.slice(-4) : addr;
}

function usd(n: number): string {
  return '$' + n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 0 : 2 });
}

/** A plain one-line description of an event. Not commentary: a readable fact. */
export function describe(e: MatchEvent, symbol: string): string {
  const d = e.data as Record<string, any>;
  switch (e.type) {
    case 'kickoff':
      return `Kick-off. ${symbol} at $${d.priceUsd}${d.poolCreatedInWindow ? ' (pool created in this window)' : ''}`;
    case 'crowd':
      return `${d.buyers} buyers and ${d.sellers} sellers; ${d.buys} buys (${usd(d.buyUsd)}) against ${d.sells} sells (${usd(d.sellUsd)})${d.flaggedTrades ? `; ${d.flaggedTrades} trades flagged anomalous` : ''}`;
    case 'dominant_wallet':
      return `One wallet (${short(d.wallet)}) made ${d.trades} of ${d.totalTrades} trades (${d.sharePct}%): ${d.buys} buys, ${d.sells} sells, ${usd(d.usd)}`;
    case 'big_buy':
      return `Big buy: ${usd(d.usd)} by ${short(d.wallet)}${d.aboveP99 ? ` (the bar is ${usd(d.thresholdUsd)})` : ''}`;
    case 'big_sell':
      return `Big sell: ${usd(d.usd)} by ${short(d.wallet)}${d.aboveP99 ? ` (the bar is ${usd(d.thresholdUsd)})` : ''}`;
    case 'new_high':
      return `New high: $${d.priceUsd}, ${d.pctFromKickoff}% above kick-off`;
    case 'new_low':
      return `New low: $${d.priceUsd}, ${d.pctFromKickoff}% from kick-off`;
    case 'buy_run':
      return `${d.count} buys in a row from ${d.wallets} wallets, ${usd(d.usd)} in ${d.seconds}s`;
    case 'sell_run':
      return `${d.count} sells in a row from ${d.wallets} wallets, ${usd(d.usd)} in ${d.seconds}s`;
    case 'pressure_flip':
      return `Pressure flips from ${d.from} to ${d.to}: buy share ${d.buyPctBefore}% then ${d.buyPctAfter}%`;
    case 'liquidity_add':
      return `Liquidity added: ${usd(d.usd)} by ${short(d.wallet)} [${d.source}]`;
    case 'liquidity_remove':
      return `Liquidity removed: ${usd(d.usd)} by ${short(d.wallet)} [${d.source}]`;
    case 'lp_burn':
      return `LP burned: ${d.lpTokens.toLocaleString('en-US', { maximumSignificantDigits: 6, maximumFractionDigits: 20 })} LP tokens${d.sharePct !== undefined ? ` (${d.sharePct}% of all)` : ''} by ${short(d.wallet)}, nothing withdrawn [${d.source}]`;
    case 'comeback':
      return `Comeback: up ${d.pctFromLow}% from the low in ${d.seconds}s`;
    case 'quiet':
      return d.untilWindowEnd ? `Trading stops: no trades for the last ${d.seconds}s of the window` : `No trades for ${d.seconds}s`;
    case 'full_time':
      return `Full time. ${symbol} at $${d.priceUsd} (${d.pctFromKickoff}% from kick-off), ${d.trades} trades, ${usd(d.volumeUsd)} volume`;
  }
}

export function printEventList(list: EventList): string {
  const chosen = new Set(list.selected);
  const out: string[] = [];
  out.push(`${list.token.symbol}  pool ${list.pool}`);
  out.push(`window ${new Date(list.window.from * 1000).toISOString()} to ${new Date(list.window.to * 1000).toISOString()} (UTC)`);
  out.push('');
  for (const e of list.events) {
    out.push(`${chosen.has(e.id) ? '*' : ' '} ${utc(e.ts)}  [${String(e.score).padStart(5)}]  ${describe(e, list.token.symbol)}`);
  }
  out.push('');
  out.push(`* = kept for the clip (${list.selected.length} of ${list.events.length})`);
  return out.join('\n');
}
