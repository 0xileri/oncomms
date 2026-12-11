import { nameInLine } from './check';
import { DETECTOR_VERSION } from './detect';
import { utc } from './format';
import type { EventList, MatchEvent } from './types';

/**
 * What the script model is told about one event, and the only numbers a line
 * about that event may contain. Each fact is a display string: the number
 * check parses these same strings, so there is one source of truth.
 */
export interface EventFacts {
  id: string;
  type: MatchEvent['type'];
  /** UTC clock time of the event, HH:MM:SS. */
  time: string;
  /** What happened, in plain words, with no numbers of its own. */
  what: string;
  /** Label to display string. */
  facts: Record<string, string>;
  /** The token's symbol. A line may write it as a name even when it holds digits. */
  symbol?: string;
  /** Which rules the number check applies to a line about this event. Absent means the current ones. */
  version?: 1 | 2;
}

export function money(n: number): string {
  const abs = Math.abs(n);
  return '$' + abs.toLocaleString('en-US', abs >= 100 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function count(n: number): string {
  return n.toLocaleString('en-US');
}

/** An amount that can be a small fraction, to 6 significant digits, so it is never shown as 0 or cut short. */
export function amount(n: number): string {
  return n.toLocaleString('en-US', { maximumSignificantDigits: 6, maximumFractionDigits: 20 });
}

/** A length of time as one fact: seconds when short, minutes once it is two minutes or more. */
function span(seconds: number, what: string): Record<string, string> {
  if (seconds <= 0) return {};
  if (seconds < 120) return { [`seconds ${what}`]: count(seconds) };
  return { [`minutes ${what}`]: String(Math.round(seconds / 6) / 10) };
}

function pct(n: number): string {
  return `${Math.abs(n)}%`;
}

/**
 * `version` is the detector version of the list the event comes from. Version
 * 1 facts are kept as they were, so a line written for an older clip is still
 * checked against the facts it was written from.
 */
export function factsFor(e: MatchEvent, symbol: string, version: 1 | 2 = DETECTOR_VERSION): EventFacts {
  const d = e.data as Record<string, any>;
  const base = { id: e.id, type: e.type, time: utc(e.ts), symbol, version };
  switch (e.type) {
    case 'kickoff':
      return { ...base, what: `The window opens on ${version !== 1 ? nameInLine(symbol) : symbol}.${d.poolCreatedInWindow ? ' The pool was created inside this window.' : ''}`, facts: {} };
    case 'crowd':
      return {
        ...base,
        what: 'How many different wallets bought and sold over the whole window, and how much.',
        facts: {
          'wallets that bought': count(d.buyers),
          'wallets that sold': count(d.sellers),
          'buy trades': count(d.buys),
          'sell trades': count(d.sells),
          'total trades': count(d.trades),
          'value bought': money(d.buyUsd),
          'value sold': money(d.sellUsd),
          ...(d.flaggedTrades > 0 ? { 'trades flagged as anomalous by the data provider': count(d.flaggedTrades) } : {}),
        },
      };
    case 'dominant_wallet':
      return {
        ...base,
        what: 'A single wallet made a large share of all the trades in the window.',
        facts: {
          'wallets involved': '1',
          'trades by that wallet': count(d.trades),
          'total trades': count(d.totalTrades),
          'its share of all trades': pct(d.sharePct),
          'its buys': count(d.buys),
          'its sells': count(d.sells),
          'value it traded': money(d.usd),
        },
      };
    case 'big_buy':
    case 'big_sell':
      return {
        ...base,
        what: `One of the largest ${e.type === 'big_buy' ? 'buys' : 'sells'} of the window, in a single trade.`,
        facts: { 'trade size': money(d.usd) },
      };
    case 'new_high':
      return { ...base, what: 'The highest price of the window.', facts: { 'rise from the opening price': pct(d.pctFromKickoff) } };
    case 'new_low':
      return { ...base, what: 'The lowest price of the window.', facts: { 'fall from the opening price': pct(d.pctFromKickoff) } };
    case 'buy_run':
    case 'sell_run':
      return {
        ...base,
        what:
          version === 1
            ? `The longest unbroken run of ${e.type === 'buy_run' ? 'buys' : 'sells'}, one after another.`
            : `An unbroken run of ${e.type === 'buy_run' ? 'buys' : 'sells'}, one after another, with no ${e.type === 'buy_run' ? 'sell' : 'buy'} between them.`,
        facts: {
          'trades in a row': count(d.count),
          'different wallets': count(d.wallets),
          'total value': money(d.usd),
          ...span(d.seconds, 'it took'),
        },
      };
    case 'pressure_flip':
      return {
        ...base,
        what: `The flow turns from mostly ${d.from} to mostly ${d.to}.`,
        facts: { 'buy share of value before': pct(d.buyPctBefore), 'buy share of value after': pct(d.buyPctAfter) },
      };
    case 'liquidity_add':
      return { ...base, what: 'Liquidity was added to the pool in one transaction.', facts: { 'value added': money(d.usd) } };
    case 'liquidity_remove':
      return { ...base, what: 'Liquidity was removed from the pool in one transaction.', facts: { 'value removed': money(d.usd) } };
    case 'lp_burn':
      return {
        ...base,
        what: 'LP tokens were burned in one transaction and nothing was withdrawn. The liquidity those tokens stood for stays in the pool.',
        facts: {
          // A burn too small to say out loud is described by its share alone, when the share is known.
          ...(version === 1
            ? { 'LP tokens burned': count(d.lpTokens) }
            : d.lpTokens >= 0.001 || d.sharePct === undefined
              ? { 'LP tokens burned': amount(d.lpTokens) }
              : {}),
          ...(d.sharePct !== undefined ? { 'share of all LP tokens': pct(d.sharePct) } : {}),
        },
      };
    case 'comeback':
      return {
        ...base,
        what: 'After the low, the price recovered.',
        facts: { 'rise from the low': pct(d.pctFromLow), ...span(d.seconds, 'from the low to the recovery') },
      };
    case 'quiet':
      return {
        ...base,
        what: d.untilWindowEnd ? 'Trading stops and does not resume before the window ends.' : 'A stretch with no trades at all.',
        facts: span(d.seconds, 'with no trades'),
      };
    case 'full_time':
      return {
        ...base,
        what: `The window closes. The price finished ${d.pctFromKickoff > 0 ? 'above' : d.pctFromKickoff < 0 ? 'below' : 'level with'} where it opened.`,
        facts: {
          ...(d.pctFromKickoff !== 0 ? { [d.pctFromKickoff > 0 ? 'rise from the opening price' : 'fall from the opening price']: pct(d.pctFromKickoff) } : {}),
          'total trades': count(d.trades),
          'total value traded': money(d.volumeUsd),
        },
      };
  }
}

/**
 * A plain line for an event, built from its facts alone. It stands in when
 * the script model has not produced a line that passes the check, so that a
 * clip does not lose a moment. It goes through the same check as any other
 * line before it is used.
 */
export function plainLine(f: EventFacts): string | null {
  const v = f.facts;
  const s = (n: string | undefined): string => (n === '1' ? '' : 's');
  switch (f.type) {
    case 'kickoff':
      return 'Kick-off, and we are under way.';
    case 'crowd':
      return v['wallets that bought'] && v['wallets that sold']
        ? `${v['wallets that bought']} wallet${s(v['wallets that bought'])} bought, ${v['wallets that sold']} wallet${s(v['wallets that sold'])} sold.`
        : null;
    case 'dominant_wallet':
      return v['trades by that wallet'] && v['total trades'] ? `One wallet made ${v['trades by that wallet']} of the ${v['total trades']} trades.` : null;
    case 'big_buy':
      return v['trade size'] ? `A ${v['trade size']} buy, in a single trade.` : null;
    case 'big_sell':
      return v['trade size'] ? `A ${v['trade size']} sell, in a single trade.` : null;
    case 'new_high':
      return v['rise from the opening price'] ? `The top of the window: up ${v['rise from the opening price']} from the open.` : null;
    case 'new_low':
      return v['fall from the opening price'] ? `The bottom of the window: down ${v['fall from the opening price']} from the open.` : null;
    case 'buy_run':
      return v['trades in a row'] ? `${v['trades in a row']} buys in a row.` : null;
    case 'sell_run':
      return v['trades in a row'] ? `${v['trades in a row']} sells in a row.` : null;
    case 'pressure_flip':
      return v['buy share of value before'] && v['buy share of value after']
        ? `The buy share of the flow goes from ${v['buy share of value before']} to ${v['buy share of value after']}.`
        : null;
    case 'liquidity_add':
      return v['value added'] ? `${v['value added']} of liquidity added in one transaction.` : null;
    case 'liquidity_remove':
      return v['value removed'] ? `${v['value removed']} of liquidity removed in one transaction.` : null;
    case 'lp_burn':
      if (v['LP tokens burned']) return `${v['LP tokens burned']} LP tokens burned in one transaction.`;
      return v['share of all LP tokens'] ? `${v['share of all LP tokens']} of all LP tokens burned in one transaction.` : null;
    case 'comeback':
      return v['rise from the low'] ? `Up ${v['rise from the low']} from the low.` : null;
    case 'quiet': {
      const [label, n] = Object.entries(v)[0] ?? [];
      if (!label) return 'A stretch with no trades at all.';
      return `${n} ${label.startsWith('seconds') ? 'second' : 'minute'}${s(n)} with no trades.`;
    }
    case 'full_time': {
      const trades = v['total trades'];
      if (!trades) return null;
      const rise = v['rise from the opening price'];
      const fall = v['fall from the opening price'];
      const move = rise ? `Up ${rise} from the open` : fall ? `Down ${fall} from the open` : 'Level with the open';
      return `Full time. ${move}, ${trades} trade${s(trades)} played.`;
    }
  }
}

/** Facts for the events a clip keeps, in time order. */
export function factsForClip(list: EventList): EventFacts[] {
  const chosen = new Set(list.selected);
  return list.events.filter((e) => chosen.has(e.id)).map((e) => factsFor(e, list.token.symbol, list.detector ?? 1));
}
