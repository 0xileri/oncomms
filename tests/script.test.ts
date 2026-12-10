import { describe, expect, it } from 'vitest';
import { checkLine } from '../src/core/check';
import type { EventFacts } from '../src/core/facts';
import { factsFor } from '../src/core/facts';
import { findNumbers, integerToWords, strayDigits, timeToWords, toSpoken } from '../src/core/speak';
import type { MatchEvent } from '../src/core/types';

describe('spoken numbers', () => {
  it('speaks whole numbers the British way', () => {
    expect(integerToWords(0)).toBe('zero');
    expect(integerToWords(29)).toBe('twenty-nine');
    expect(integerToWords(147)).toBe('one hundred and forty-seven');
    expect(integerToWords(153)).toBe('one hundred and fifty-three');
    expect(integerToWords(2816)).toBe('two thousand eight hundred and sixteen');
    expect(integerToWords(1005)).toBe('one thousand and five');
    expect(integerToWords(13000)).toBe('thirteen thousand');
    expect(integerToWords(1200000)).toBe('one million two hundred thousand');
  });

  it('speaks clock times', () => {
    expect(timeToWords('17:28')).toBe('seventeen twenty-eight');
    expect(timeToWords('17:28:14')).toBe('seventeen twenty-eight and fourteen seconds');
    expect(timeToWords('09:05')).toBe('nine oh five');
    expect(timeToWords('12:00')).toBe('twelve hundred');
  });

  it('turns every number in a line into words and leaves the rest alone', () => {
    expect(toSpoken('2,816 buyers through the turnstiles, and only 29 found the exit!')).toBe(
      'two thousand eight hundred and sixteen buyers through the turnstiles, and only twenty-nine found the exit!',
    );
    expect(toSpoken('A $13,940 buy at 17:28:14, up 39.1%.')).toBe(
      'A thirteen thousand nine hundred and forty dollar buy at seventeen twenty-eight and fourteen seconds, up thirty-nine point one percent.',
    );
    expect(toSpoken('Just $0.37 changes hands.')).toBe('Just thirty-seven cents changes hands.');
  });

  it('finds each kind of number', () => {
    const kinds = findNumbers('At 12:48:01, $418 in, 96.9% up, 299 trades').map((t) => [t.kind, t.value]);
    expect(kinds).toEqual([
      ['time', 12 * 3600 + 48 * 60 + 1],
      ['money', 418],
      ['percent', 96.9],
      ['number', 299],
    ]);
  });

  it('reports digits it cannot read', () => {
    expect(strayDigits('The 2nd goal, a 10x from $418')).toEqual(['2nd', '10x']);
    expect(strayDigits('129 buyers and 93 sellers')).toEqual([]);
  });
});

const crowd: EventFacts = {
  id: 'crowd-1',
  type: 'crowd',
  time: '17:20:00',
  what: '',
  facts: { 'wallets that bought': '2,816', 'wallets that sold': '29', 'total trades': '3,010', 'value bought': '$91,204' },
};
const pull: EventFacts = { id: 'liquidity_remove-1', type: 'liquidity_remove', time: '17:28:14', what: '', facts: { 'value removed': '$40,000' } };

describe('number check', () => {
  it('passes exact facts', () => {
    expect(checkLine('2,816 buyers through the turnstiles and only 29 have found the exit. 29!', crowd).ok).toBe(true);
    expect(checkLine('$91,204 has come in.', crowd).ok).toBe(true);
  });

  it('rejects a number that is not a fact of this event', () => {
    const r = checkLine('2,900 buyers through the turnstiles.', crowd);
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/2,900/);
  });

  it('rejects a fact used as the wrong kind of number', () => {
    expect(checkLine('29% of them got out.', crowd).ok).toBe(false);
    expect(checkLine('$29 got out.', crowd).ok).toBe(false);
  });

  it('rejects a rounding that is more than 5% from the fact, even with a marker word', () => {
    // 2,816 is 6.5% short of 3,000, and 3,010 is on the wrong side of "nearly".
    expect(checkLine('Nearly 3,000 have come in.', crowd).ok).toBe(false);
  });
});

describe('rounding rule', () => {
  it('accepts "nearly" just above the fact and rejects it too far or on the wrong side', () => {
    expect(checkLine('Nearly 2,900 have come in.', crowd).ok).toBe(true); // 2,816 is 2.9% below
    expect(checkLine('Nearly 3,500 have come in.', crowd).ok).toBe(false); // 19.5% off
    expect(checkLine('Nearly 2,800 have come in.', crowd).ok).toBe(false); // fact is above 2,800
  });

  it('accepts "over" just below the fact and rejects the wrong side', () => {
    expect(checkLine('Over 2,800 buyers.', crowd).ok).toBe(true);
    expect(checkLine('Over 3,100 buyers.', crowd).ok).toBe(false);
  });

  it('accepts "about" on either side', () => {
    expect(checkLine('About 2,800 buyers.', crowd).ok).toBe(true);
    expect(checkLine('About 2,900 buyers.', crowd).ok).toBe(true);
    expect(checkLine('About 4,000 buyers.', crowd).ok).toBe(false);
  });

  it('rejects a rounded number with no marker word', () => {
    expect(checkLine('2,800 buyers.', crowd).ok).toBe(false);
  });
});

describe('time check', () => {
  it('accepts the event time to the second or to the minute', () => {
    expect(checkLine('17:28:14. That is the exact moment the liquidity went: $40,000.', pull).ok).toBe(true);
    expect(checkLine('We are coming up to 17:28 on the clock...', pull).ok).toBe(true);
  });

  it('rejects any other time', () => {
    expect(checkLine('At 17:29 the liquidity went.', pull).ok).toBe(false);
    expect(checkLine('At 17:28:15 the liquidity went.', pull).ok).toBe(false);
  });
});

describe('claims check', () => {
  it('rejects identity, intent, accusation and advice', () => {
    for (const line of [
      'The developer has left the stadium!',
      'This is a rug, plain and simple.',
      'They planned this from the first whistle.',
      'That wallet is a bot.',
      'An insider gets out early.',
      'Buy now before the second leg.',
    ]) {
      const r = checkLine(line, pull);
      expect(r.ok, line).toBe(false);
      expect(r.problems.join(' ')).toMatch(/identity, intent or advice/);
    }
  });

  it('passes a line that only says what happened', () => {
    expect(checkLine('AND THE LIQUIDITY IS GONE! $40,000 pulled in a single transaction!', pull).ok).toBe(true);
  });

  it('rejects numbers written in words, which cannot be checked', () => {
    expect(checkLine('Nearly three thousand have come in.', crowd).ok).toBe(false);
    expect(checkLine('Half of them are gone.', crowd).ok).toBe(false);
  });

  it('rejects number forms it cannot read', () => {
    expect(checkLine('A 10x in the making.', crowd).ok).toBe(false);
  });
});

describe('facts', () => {
  it('gives the model only speakable numbers, and the check accepts each of them', () => {
    const e: MatchEvent = {
      id: 'dominant_wallet-1',
      type: 'dominant_wallet',
      ts: Date.UTC(2026, 11, 9, 17, 20, 5) / 1000,
      sigs: ['s'],
      data: { wallet: 'W', trades: 147, totalTrades: 153, sharePct: 96.1, buys: 74, sells: 73, usd: 5120.4 },
      score: 98,
    };
    const f = factsFor(e, 'TEST');
    expect(f.time).toBe('17:20:05');
    expect(f.facts['trades by that wallet']).toBe('147');
    expect(f.facts['its share of all trades']).toBe('96.1%');
    expect(f.facts['value it traded']).toBe('$5,120');
    expect(checkLine('153 trades on the sheet, and 147 of them are the same wallet! 96.1%!', f).ok).toBe(true);
    expect(checkLine('1 wallet, 74 buys, 73 sells, $5,120.', f).ok).toBe(true);
  });

  it('never hands over a negative sign: direction is in the words', () => {
    const e: MatchEvent = { id: 'new_low-1', type: 'new_low', ts: 0, sigs: [], data: { priceUsd: 0.00007, pctFromKickoff: -29.4 }, score: 59 };
    const f = factsFor(e, 'TEST');
    expect(f.facts).toEqual({ 'fall from the opening price': '29.4%' });
    expect(checkLine('Down 29.4% from the opening whistle!', f).ok).toBe(true);
  });
});

describe('amounts before a noun', () => {
  it('says "dollar sell", not "dollars sell"', () => {
    expect(toSpoken('A single $2,326 sell.')).toBe('A single two thousand three hundred and twenty-six dollar sell.');
    expect(toSpoken('He sells $2,326.')).toBe('He sells two thousand three hundred and twenty-six dollars.');
  });
});

describe('lines must say something checkable', () => {
  const facts: EventFacts = { id: 'e1', type: 'big_sell', time: '14:24:58', what: 'A big sell.', facts: { 'trade size': '$1,346' } };
  it('rejects a line that is only atmosphere', () => {
    expect(checkLine('The away end is louder now, and the pressure keeps building...', facts).ok).toBe(false);
  });
  it('accepts the same mood with the fact in it', () => {
    expect(checkLine('The away end is louder now: a $1,346 sell.', facts).ok).toBe(true);
  });
  it('lets an event with no facts have a line without numbers', () => {
    expect(checkLine('And we are under way.', { ...facts, type: 'kickoff', facts: {} }).ok).toBe(true);
  });
});

