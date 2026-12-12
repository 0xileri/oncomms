import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLine, nameInLine } from '../src/core/check';
import type { ClipData } from '../src/core/clip-types';
import { detect } from '../src/core/detect';
import { factsFor, factsForClip, plainLine, type EventFacts } from '../src/core/facts';
import { findNumbers, strayDigits, symbolSpans, toSpoken } from '../src/core/speak';
import type { MatchEvent, TradeRecord } from '../src/core/types';

const ok = (line: string, facts: EventFacts): boolean => checkLine(line, facts).ok;
const why = (line: string, facts: EventFacts): string => checkLine(line, facts).problems.join(' | ');

const crowd: EventFacts = {
  id: 'crowd-1',
  type: 'crowd',
  time: '17:20:00',
  what: '',
  facts: { 'wallets that bought': '120', 'wallets that sold': '80', 'buy trades': '300', 'sell trades': '150', 'total trades': '450', 'value bought': '$9,000', 'value sold': '$4,000' },
};
const low: EventFacts = { id: 'new_low-1', type: 'new_low', time: '17:21:00', what: '', facts: { 'fall from the opening price': '12.3%' } };
const high: EventFacts = { id: 'new_high-1', type: 'new_high', time: '17:22:00', what: '', facts: { 'rise from the opening price': '21.3%' } };
const bigBuy: EventFacts = { id: 'big_buy-1', type: 'big_buy', time: '17:23:00', what: '', facts: { 'trade size': '$13.94' } };
const bigSell: EventFacts = { id: 'big_sell-1', type: 'big_sell', time: '17:24:00', what: '', facts: { 'trade size': '$2,326' } };
const kickoff: EventFacts = { id: 'kickoff-1', type: 'kickoff', time: '17:20:00', what: '', facts: {} };
const fullTime: EventFacts = { id: 'full_time-1', type: 'full_time', time: '17:50:00', what: '', facts: { 'fall from the opening price': '88.3%', 'total trades': '5,432' } };
const pull: EventFacts = { id: 'liquidity_remove-1', type: 'liquidity_remove', time: '17:28:14', what: '', facts: { 'value removed': '$40,000' } };
const add: EventFacts = { id: 'liquidity_add-1', type: 'liquidity_add', time: '17:28:14', what: '', facts: { 'value added': '$40,000' } };

describe('a number has to mean what its fact measures', () => {
  it('rejects buyers and sellers swapped', () => {
    expect(ok('120 wallets buying, 80 selling.', crowd)).toBe(true);
    expect(why('80 wallets buying, 120 selling: the sellers are swamped.', crowd)).toMatch(/80 is selling in this event's facts/);
    expect(ok('$4,000 bought.', crowd)).toBe(false);
    expect(ok('$9,000 bought and $4,000 sold.', crowd)).toBe(true);
  });

  it('holds each number to the nearest buy or sell word in its own part of the sentence', () => {
    expect(ok('120 buyers through the turnstiles and only 80 have found the exit.', crowd)).toBe(true);
    expect(ok('120 found the exit.', crowd)).toBe(false);
    expect(ok('300 buys against 150 sells.', crowd)).toBe(true);
    expect(ok('150 buys against 300 sells.', crowd)).toBe(false);
  });

  it('rejects a fall called a rise and a rise called a fall', () => {
    expect(ok('Down 12.3% from the opening price.', low)).toBe(true);
    expect(why('Up 12.3% from the opening price, a new peak!', low)).toMatch(/12\.3% is a fall/);
    expect(ok('21.3% above the open.', high)).toBe(true);
    expect(ok('It drops 21.3% in a blink.', high)).toBe(false);
    expect(ok('Down 88.3%, over 5,400 trades played.', fullTime)).toBe(true);
    expect(ok('Up 88.3%, over 5,400 trades played.', fullTime)).toBe(false);
  });

  it('reads a word in another part of the sentence as being about something else', () => {
    expect(ok('UP 47.1% FROM THE LOW AT 23:15!', { id: 'comeback-1', type: 'comeback', time: '23:15:49', what: '', facts: { 'rise from the low': '47.1%' } })).toBe(true);
    expect(ok('The floor had fallen away, but now: up 21.3%.', high)).toBe(true);
  });

  it('rejects a big buy called a sell, and liquidity added called pulled', () => {
    expect(ok('A $2,326 sell, in a single trade.', bigSell)).toBe(true);
    expect(ok('A $2,326 buy, in a single trade.', bigSell)).toBe(false);
    expect(ok('$40,000 pulled in a single transaction!', pull)).toBe(true);
    expect(ok('$40,000 added in a single transaction!', pull)).toBe(false);
    expect(ok('$40,000 pulled in a single transaction!', add)).toBe(false);
  });
});

describe('a number may not be hedged into a bound', () => {
  it.each(['Fewer than 120 wallets bought.', 'Under 120 wallets bought.', 'At least 120 wallets bought.', 'Up to 120 wallets bought.', 'No more than 120 wallets bought.', '120 or more wallets bought.', '120+ wallets bought.'])(
    'rejects: %s',
    (line) => {
      expect(why(line, crowd)).toMatch(/into a bound/);
    },
  );

  it('rejects a rounding word in front of the exact fact', () => {
    expect(why('Over 120 wallets bought.', crowd)).toMatch(/exact fact/);
    expect(ok('Nearly 120 wallets bought.', crowd)).toBe(false);
    expect(ok('About 120 wallets bought.', crowd)).toBe(true);
    expect(ok('Just under 125 wallets bought.', crowd)).toBe(true);
  });
});

describe('"up to" before a percentage', () => {
  const flip: EventFacts = { id: 'pressure_flip-1', type: 'pressure_flip', time: '17:25:00', what: '', facts: { 'buy share of value before': '14%', 'buy share of value after': '84%' } };

  it('is a direction after other words, and still a bound at the start of a sentence or before a count', () => {
    expect(why('Possession swings, buy share up to 84%.', flip)).toBe('');
    expect(why('It goes all the way up to 21.3% above the open.', high)).toBe('');
    expect(why('Up to 84% of the flow is buys.', flip)).toMatch(/into a bound/);
    expect(why('A late surge. Up to 21.3% it goes.', high)).toMatch(/into a bound/);
    expect(why('The crowd swells, up to 120 wallets bought.', crowd)).toMatch(/into a bound/);
  });

  it('still holds the number to its direction', () => {
    expect(ok('It slides all the way up to 12.3%.', low)).toBe(false);
  });
});

describe('a side word that is denied, or sits inside a longer phrase', () => {
  const run: EventFacts = { id: 'buy_run-1', type: 'buy_run', time: '17:26:00', what: '', facts: { 'trades in a row': '15', 'different wallets': '9', 'total value': '$1,204' } };
  const comeback: EventFacts = { id: 'comeback-1', type: 'comeback', time: '23:15:49', what: '', facts: { 'rise from the low': '47.1%' } };

  it('does not hold a negated word against the number', () => {
    expect(why('15 trades in a row without a sell.', run)).toBe('');
    expect(why('Not a sell in sight for 15 trades.', run)).toBe('');
    expect(why('15 trades in a row, not a single sell in there.', run)).toBe('');
    expect(why('Down 12.3% with no recovery.', low)).toBe('');
  });

  it('still rejects the plain opposite', () => {
    expect(ok('15 sells in a row.', run)).toBe(false);
    expect(ok('15 trades in a row of selling.', run)).toBe(false);
    // A denial does not reach across the number, or past its own side word.
    expect(ok('Without a doubt 15 sells.', run)).toBe(false);
    expect(ok('Never a buy: 15 sells.', run)).toBe(false);
  });

  it('reads "gives up" and "coughs up" as a fall', () => {
    expect(why('QEPE gives up 12.3% from the open.', { ...low, symbol: 'QEPE' })).toBe('');
    expect(why('It coughs up 12.3%.', low)).toBe('');
    expect(ok('It gives up 21.3%.', high)).toBe(false);
  });

  it('reads recover, rebound, bounce and "wins back" as a rise', () => {
    expect(why('RUMORS recovers 47.1% from the drop.', { ...comeback, symbol: 'RUMORS' })).toBe('');
    expect(why('A 47.1% bounce off the fall.', comeback)).toBe('');
    expect(why('It wins back 47.1% from the crash.', comeback)).toBe('');
    expect(ok('A 12.3% rebound.', low)).toBe(false);
  });
});

describe('quantities in words', () => {
  it.each([
    'The price doubled as 120 wallets piled in.',
    'It tripled, with 120 wallets buying.',
    'Halving in a minute, 80 wallets selling.',
    '120 wallets bought, a quarter of the ground.',
    'A third of them sold: 80 wallets.',
    'Most of the 450 trades were buys.',
    'The majority bought: 120 wallets.',
    'Every one of the 80 sold.',
    'Several wallets sold, 80 in all.',
    'A tenfold move with 120 buyers.',
  ])('rejects: %s', (line) => {
    expect(why(line, crowd)).toMatch(/quantity written in words/);
  });

  it('leaves ordinary words alone', () => {
    expect(ok('Almost silent now: 80 wallets sold.', crowd)).toBe(true);
    expect(ok('The drama unfolds: 120 wallets bought.', crowd)).toBe(true);
    expect(ok('One wallet, a single trade: $2,326 sold.', bigSell)).toBe(true);
  });
});

describe('money and percent forms', () => {
  it('does not read "$13.94k" as $13.94', () => {
    expect(findNumbers('A $13.94k buy lands.')).toEqual([]);
    expect(strayDigits('A $13.94k buy lands.')).toEqual(['$13.94k']);
    expect(ok('A $13.94k buy lands.', bigBuy)).toBe(false);
    expect(ok('A $13.94 buy lands.', bigBuy)).toBe(true);
    expect(ok('A $13.94M buy lands.', bigBuy)).toBe(false);
  });

  it('does not read a percent with a letter or digits glued in front', () => {
    expect(ok('Down x12.3% from the opening price.', low)).toBe(false);
    expect(ok('Down 1,12.3% from the opening price.', low)).toBe(false);
  });

  it('still reads a number at the end of a sentence', () => {
    expect(findNumbers('It ends at $13.94. And 5,432.').map((t) => t.value)).toEqual([13.94, 5432]);
    expect(toSpoken('Just $13.94.')).toBe('Just thirteen dollars and ninety-four cents.');
  });
});

describe('kick-off and full time are names of one event each', () => {
  it('rejects "kick-off" on a trade minutes into the window', () => {
    const facts: EventFacts = { id: 'big_buy-1', type: 'big_buy', time: '23:31:11', what: '', facts: { 'trade size': '$868' } };
    expect(why('Kick-off on CAT, and one wallet opens the scoring with a $868 buy.', facts)).toMatch(/kick-off event only/);
    expect(ok('One wallet lands a $868 buy.', facts)).toBe(true);
  });

  it('accepts them on their own events', () => {
    expect(ok('Kick-off, and we are under way.', kickoff)).toBe(true);
    expect(ok('Full time. Down 88.3%.', fullTime)).toBe(true);
    expect(ok('The final whistle goes on a $2,326 sell.', bigSell)).toBe(false);
  });

  it('rejects wording that places the event against another one', () => {
    expect(why('Same second, another sell: $2,326.', bigSell)).toMatch(/compares this event/);
    expect(ok('Seconds later, a $2,326 sell takes some possession back.', bigSell)).toBe(false);
    expect(ok('A single $2,326 sell, the biggest shot yet.', bigSell)).toBe(false);
    const comeback: EventFacts = { id: 'comeback-1', type: 'comeback', time: '23:15:49', what: '', facts: { 'rise from the low': '47.1%', 'seconds from the low to the recovery': '45' } };
    expect(ok('45 seconds later it is up 47.1%!', comeback)).toBe(true);
  });
});

describe('line length', () => {
  it('rejects more than 14 words or 80 characters', () => {
    expect(why('One wallet steps up and puts a $2,326 sell through the middle of the park right now, wow.', bigSell)).toMatch(/too long/);
    expect(ok('A $2,326 sell.', bigSell)).toBe(true);
  });
});

describe("the token's own symbol is a name", () => {
  const named = (symbol: string): EventFacts => ({ ...kickoff, symbol });
  const sold = (symbol: string): EventFacts => ({ ...bigSell, symbol });

  it('accepts a symbol with digits in it', () => {
    expect(ok('Kick-off, and AI16Z is under way.', named('AI16Z'))).toBe(true);
    expect(ok('SPX6900 takes a $2,326 sell.', sold('SPX6900'))).toBe(true);
    expect(ok('$AI16Z takes a $2,326 sell.', sold('AI16Z'))).toBe(true);
    // Another token's name is still a stray number form.
    expect(ok('Kick-off, and AI16Z is under way.', named('CAT'))).toBe(false);
  });

  it('accepts a symbol that is a listed word, without letting the word itself through', () => {
    expect(ok('Kick-off on RUG.', named('RUG'))).toBe(true);
    expect(ok('$BOT takes a $2,326 sell.', sold('BOT'))).toBe(true);
    expect(ok('HALF takes a $2,326 sell.', sold('HALF'))).toBe(true);
    expect(ok('Kick-off on RUG, and this is a rug.', named('RUG'))).toBe(false);
    expect(ok('Half of HALF is gone after a $2,326 sell.', sold('HALF'))).toBe(false);
    // A symbol spelled in lower case is a name only in capitals or after "$".
    expect(ok('This is a scam: a $2,326 sell.', sold('scam'))).toBe(false);
    expect(ok('$scam takes a $2,326 sell.', sold('scam'))).toBe(true);
  });

  it('accepts a lower-case symbol with digits as written, but not one that reads as a quantity', () => {
    expect(why('Kick-off on ai16z.', named('ai16z'))).toBe('');
    expect(why('Full time. wif2 ends 88.3% down.', { ...fullTime, symbol: 'wif2' })).toBe('');
    expect(why('pump420 takes a $2,326 sell.', sold('pump420'))).toBe('');
    expect(toSpoken('ai16z takes a $20 sell.', 'ai16z')).toBe('ai16z takes a twenty dollar sell.');
    // "10x" and "x2" say how much something multiplied, whatever the token is called.
    expect(ok('A 10x in the making: a $2,326 sell.', sold('10x'))).toBe(false);
    expect(ok('An x2 move and a $2,326 sell.', sold('x2'))).toBe(false);
    expect(ok('X2 takes a $2,326 sell.', sold('x2'))).toBe(true);
  });

  it('tells the model which form of the symbol reads as a name', () => {
    expect(nameInLine('CAT')).toBe('CAT');
    expect(nameInLine('Fartcoin')).toBe('Fartcoin');
    expect(nameInLine('wif')).toBe('wif');
    expect(nameInLine('ai16z')).toBe('ai16z');
    expect(nameInLine('67')).toBe('the 67 token');
    for (const word of ['dev', 'bot', 'half', 'rug', 'x2']) {
      expect(nameInLine(word)).toBe(word.toUpperCase());
      expect(why(`Kick-off on ${nameInLine(word)}.`, named(word))).toBe('');
    }
    const e: MatchEvent = { id: 'kickoff-1', type: 'kickoff', ts: 0, sigs: [], data: { priceUsd: 1, poolCreatedInWindow: false }, score: 25 };
    expect(factsFor(e, 'dev').what).toBe('The window opens on DEV.');
    expect(factsFor(e, 'dev', 1).what).toBe('The window opens on dev.');
  });

  it('takes a symbol that is only a number as a name where the line says it is one', () => {
    expect(ok('Kick-off for the 67 token.', named('67'))).toBe(true);
    expect(ok('67 wallets sold $2,326.', sold('67'))).toBe(false);
    expect(symbolSpans('the 67 token saw 67 sells', '67')).toEqual([{ start: 4, end: 6 }]);
  });

  it('speaks the digits of a symbol as written, and a number-only symbol as a number', () => {
    expect(toSpoken('AI16Z takes a $20 sell.', 'AI16Z')).toBe('AI16Z takes a twenty dollar sell.');
    expect(toSpoken('The 67 token: 5 sells.', '67')).toBe('The sixty-seven token: five sells.');
  });

  it('factsFor carries the symbol', () => {
    const e: MatchEvent = { id: 'kickoff-1', type: 'kickoff', ts: 0, sigs: [], data: { priceUsd: 1, poolCreatedInWindow: false }, score: 25 };
    expect(factsFor(e, 'AI16Z').symbol).toBe('AI16Z');
    expect(factsFor(e, '67').what).toBe('The window opens on the 67 token.');
  });
});

describe('small LP burns', () => {
  const burn = (lpTokens: number, sharePct?: number): MatchEvent => ({
    id: 'lp_burn-1',
    type: 'lp_burn',
    ts: 0,
    sigs: ['s'],
    data: { lpTokens, ...(sharePct !== undefined ? { sharePct } : {}), wallet: 'W', source: 'rpc' },
    score: 50,
  });

  it('never shows a real burn as 0 LP tokens', () => {
    expect(factsFor(burn(0.000123456), 'T').facts).toEqual({ 'LP tokens burned': '0.000123456' });
    expect(factsFor(burn(12.3456), 'T').facts).toEqual({ 'LP tokens burned': '12.3456' });
    expect(factsFor(burn(1250000, 62.5), 'T').facts).toEqual({ 'LP tokens burned': '1,250,000', 'share of all LP tokens': '62.5%' });
  });

  it('describes a tiny burn by its share when the share is known', () => {
    expect(factsFor(burn(0.000123456, 4.2), 'T').facts).toEqual({ 'share of all LP tokens': '4.2%' });
  });

  it('keeps version 1 facts as they were', () => {
    expect(factsFor(burn(12.3456), 'T', 1).facts).toEqual({ 'LP tokens burned': '12.346' });
  });
});

describe('the plain line built from the facts', () => {
  const records = readdirSync('records').filter((n) => n.endsWith('.json'));

  it.each(records)('%s: every event has one, and it passes the current check', (name) => {
    const record = JSON.parse(readFileSync(`records/${name}`, 'utf8')) as TradeRecord;
    const list = detect(record, { version: 2 });
    expect(list.events.length).toBeGreaterThan(3);
    for (const e of list.events) {
      for (const symbol of [list.token.symbol, 'dev', '67']) {
        const f = factsFor(e, symbol, 2);
        const line = plainLine(f);
        expect(line, e.id).not.toBeNull();
        expect(checkLine(line!, f).problems, `${e.id}: ${line}`).toEqual([]);
      }
    }
  });

  it('covers the event types the records do not hold', () => {
    const cases: EventFacts[] = [
      add,
      pull,
      { id: 'lp_burn-1', type: 'lp_burn', time: '17:00:00', what: '', facts: { 'LP tokens burned': '0.000123456' } },
      { id: 'lp_burn-2', type: 'lp_burn', time: '17:00:00', what: '', facts: { 'share of all LP tokens': '4.2%' } },
      { id: 'quiet-1', type: 'quiet', time: '17:00:00', what: '', facts: { 'seconds with no trades': '119' } },
      { id: 'quiet-2', type: 'quiet', time: '17:00:00', what: '', facts: { 'minutes with no trades': '26.7' } },
      { id: 'sell_run-1', type: 'sell_run', time: '17:00:00', what: '', facts: { 'trades in a row': '15', 'total value': '$900' } },
      { id: 'dominant_wallet-1', type: 'dominant_wallet', time: '17:00:00', what: '', facts: { 'wallets involved': '1', 'trades by that wallet': '147', 'total trades': '153', 'its buys': '147', 'its sells': '6' } },
      { id: 'full_time-1', type: 'full_time', time: '17:00:00', what: '', facts: { 'total trades': '1', 'total value traded': '$5.00' } },
      { id: 'full_time-2', type: 'full_time', time: '17:00:00', what: '', facts: { 'rise from the opening price': '321.8%', 'total trades': '5,432', 'total value traded': '$91,204' } },
      { ...crowd, facts: { ...crowd.facts, 'wallets that bought': '1', 'wallets that sold': '1' } },
    ];
    for (const f of cases) {
      const line = plainLine(f);
      expect(checkLine(line!, { ...f, version: 2 }).problems, `${f.id}: ${line}`).toEqual([]);
    }
  });
});

describe('clips made before these rules', () => {
  const samples = readdirSync('samples');

  it.each(samples)('%s: its captions are held to the rules they were written under, and still pass', (name) => {
    const clip = JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as ClipData;
    const record = JSON.parse(readFileSync(`records/${name}.json`, 'utf8')) as TradeRecord;
    const facts = new Map(factsForClip(detect(record)).map((f) => [f.id, f]));
    for (const line of clip.lines) {
      const own = facts.get(line.eventId)!;
      expect(own.version).toBe(1);
      expect(checkLine(line.caption, own).problems, line.caption).toEqual([]);
    }
  });

  it('the current rules would not have let the opening lines call a later trade the kick-off', () => {
    const clip = JSON.parse(readFileSync('samples/collapse-cat/clip.json', 'utf8')) as ClipData;
    const record = JSON.parse(readFileSync('records/collapse-cat.json', 'utf8')) as TradeRecord;
    const first = clip.lines[0]!;
    const facts = factsForClip(detect(record)).find((f) => f.id === first.eventId)!;
    expect(checkLine(first.caption, facts, { version: 2 }).ok).toBe(false);
  });
});

describe('a number has to count what its fact counts', () => {
  const wallet: EventFacts = {
    id: 'dominant_wallet-1',
    type: 'dominant_wallet',
    time: '17:25:00',
    what: '',
    facts: { 'wallets involved': '1', 'trades by that wallet': '50', 'total trades': '197', 'its share of all trades': '25.4%', 'its buys': '12', 'its sells': '0', 'value it traded': '$3,000' },
  };
  const run: EventFacts = { id: 'buy_run-1', type: 'buy_run', time: '17:26:00', what: '', facts: { 'trades in a row': '12', 'different wallets': '9', 'total value': '$1,204', 'seconds it took': '45' } };
  const quiet: EventFacts = { id: 'quiet-1', type: 'quiet', time: '17:27:00', what: '', facts: { 'minutes with no trades': '3.5' } };

  it('rejects trades stated as wallets and wallets stated as trades', () => {
    expect(why('120 wallets bought, 80 wallets sold.', crowd)).toBe('');
    expect(why('300 wallets bought, 150 wallets sold.', crowd)).toMatch(/300 counts trades/);
    expect(why('120 buys against 80 sells.', crowd)).toMatch(/120 counts wallets/);
    expect(why('12 buys in a row from 9 different wallets.', run)).toBe('');
    expect(ok('9 buys in a row from 12 wallets.', run)).toBe(false);
    expect(why('One wallet made 50 of the 197 trades.', wallet)).toBe('');
  });

  it('rejects the wrong unit of time', () => {
    expect(why('3.5 minutes with no trades.', quiet)).toBe('');
    expect(ok('3.5 seconds with no trades.', quiet)).toBe(false);
    expect(ok('3.5 hours with no trades.', quiet)).toBe(false);
    expect(why('12 buys in a row in 45 seconds.', run)).toBe('');
    expect(ok('12 buys in a row in 45 minutes.', run)).toBe(false);
  });

  it('rejects a word after a number that changes what it is', () => {
    expect(why('Full time, up 45 percent.', { ...fullTime, facts: { ...fullTime.facts, 'total trades': '45' } })).toMatch(/"percent" after 45/);
    expect(ok('A 12-fold rise on the buy run.', run)).toBe(false);
    expect(ok('The price is 12 times the open.', run)).toBe(false);
    expect(ok('A $2,326 K sell.', bigSell)).toBe(false);
    expect(ok('A $2,326 grand sell.', bigSell)).toBe(false);
    expect(ok('A $2,326 sell at 5:24 pm.', { ...bigSell, time: '05:24:00' })).toBe(false);
    expect(why('A $2,326 sell at 05:24.', { ...bigSell, time: '05:24:00' })).toBe('');
  });

  it('rejects two numbers that read as one', () => {
    expect(ok('One wallet made 12 000 trades.', wallet)).toBe(false);
  });

  it('rejects a sign in front of a number', () => {
    expect(ok('The price moves +12.3% from the open.', low)).toBe(false);
    expect(ok('The price moves -21.3% from the open.', high)).toBe(false);
    expect(ok('The price moves −21.3% from the open.', high)).toBe(false);
    // A dash between words is not a sign.
    expect(why('New low - down 12.3% from the open.', low)).toBe('');
  });

  it('rejects numerals other than the digits 0 to 9, letters that are not Latin, and hidden characters', () => {
    expect(ok('Down 12.3%, a ９９% slide.', low)).toBe(false);
    expect(ok('Down 12.3% with ٩٩ sellers.', low)).toBe(false);
    expect(ok('Down 12.3% and ½ the pool gone.', low)).toBe(false);
    expect(ok('Kick-off with ９９ wallets in.', kickoff)).toBe(false);
    expect(why('A $13.94 buy from the dеv.', bigBuy)).toMatch(/not a Latin letter/);
    expect(why('A $13.94 buy from the d​ev.', bigBuy)).toMatch(/cannot be seen/);
    // Curly quotes, dashes and accents in ordinary words are fine.
    expect(why('A $13.94 buy — what a début, “magic”…', bigBuy)).toBe('');
  });
});

describe('a rise or a fall stated anywhere in the line', () => {
  it('holds a number to a direction word in another part when its own part has none', () => {
    expect(ok('The price soars, 12.3% from the open.', low)).toBe(false);
    expect(ok('What a rally! 12.3% from the opening price.', low)).toBe(false);
    expect(why('What a collapse! 12.3% from the opening price.', low)).toBe('');
  });

  it('reads a denied direction as the other direction', () => {
    expect(ok('The price is not down 12.3% from the open.', low)).toBe(false);
    expect(why('No way back: 12.3% off the opening price.', low)).toBe('');
  });

  it('knows more words for a rise and a fall', () => {
    for (const word of ['increase', 'spike']) expect(ok(`A 12.3% ${word} from the open.`, low), word).toBe(false);
    for (const word of ['decline', 'dip', 'slump']) expect(ok(`A 21.3% ${word} from the open.`, high), word).toBe(false);
    expect(why('A 12.3% dip from the open.', low)).toBe('');
  });
});

describe('a flip has a before and an after', () => {
  const flip: EventFacts = { id: 'pressure_flip-1', type: 'pressure_flip', time: '17:29:00', what: '', facts: { 'buy share of value before': '84%', 'buy share of value after': '12%' } };

  it('rejects the two shares stated the other way round', () => {
    expect(why('The buy share of the flow goes from 84% to 12%.', flip)).toBe('');
    expect(why('The buy share sinks to 12% from 84%.', flip)).toBe('');
    expect(why('Buy share 84%, then 12%.', flip)).toBe('');
    expect(ok('The buy share of the flow goes from 12% to 84%.', flip)).toBe(false);
    expect(ok('Buy share 12%, then 84%.', flip)).toBe(false);
  });
});

describe('a count of none', () => {
  it('is rejected where the counts can show otherwise, and allowed in a run or a quiet spell', () => {
    expect(ok('120 wallets bought, no sellers anywhere.', crowd)).toBe(false);
    expect(ok('120 wallets bought and not a single seller.', crowd)).toBe(false);
    const run: EventFacts = { id: 'buy_run-1', type: 'buy_run', time: '17:26:00', what: '', facts: { 'trades in a row': '15' } };
    expect(why('15 buys in a row, no sells between them.', run)).toBe('');
  });
});

describe('more ways to name a person, a motive or advice', () => {
  it.each(['deployers', 'creators', 'owners', 'Rugging', 'Scamming', 'fraudulent', 'Sniped', 'botted', 'a guarantee', 'pump and dump', 'whale', 'hacker', 'exploiter', 'to the moon', 'Buy the dip', 'Get in now', 'He knew', 'd-e-v'])(
    'rejects "%s"',
    (words) => {
      expect(why(`A $13.94 buy, ${words}.`, bigBuy)).toMatch(/claim about identity, intent or advice/);
    },
  );
});

describe('the one clip made under these rules before they were tightened', () => {
  it('still passes: its captions are held to the rules as they are now', () => {
    const wallet: EventFacts = {
      id: 'dominant_wallet-1',
      type: 'dominant_wallet',
      time: '12:13:00',
      what: '',
      facts: { 'wallets involved': '1', 'trades by that wallet': '907', 'total trades': '1,942', 'its share of all trades': '46.7%', 'its buys': '455', 'its sells': '452', 'value it traded': '$20,000' },
    };
    expect(why('One wallet on the ball: 907 trades, 46.7% of all trades.', wallet)).toBe('');
    expect(ok('One wallet on the ball: 907 wallets, 46.7% of all trades.', wallet)).toBe(false);
  });
});
