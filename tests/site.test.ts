import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { factsOf } from '../src/app/clip-facts';
import { clock, lineAt, loudestLine, plural, shownName } from '../src/app/site';
import type { ClipData } from '../src/core/clip-types';
import type { TradeRecord } from '../src/core/types';

describe('names shown on a page', () => {
  it('leaves an ordinary symbol alone', () => {
    expect(shownName('CAT')).toBe('CAT');
    expect(shownName('Punch / SOL', 32)).toBe('Punch / SOL');
  });

  it('cuts a long one and marks the cut', () => {
    const shown = shownName('A'.repeat(200));
    expect(Array.from(shown)).toHaveLength(24);
    expect(shown.endsWith('…')).toBe(true);
  });

  it('keeps it on one line and drops invisible and direction-changing characters', () => {
    expect(shownName('  BUY\nNOW\t\u202eevil\u200b  ')).toBe('BUY NOW evil');
  });

  it('never returns nothing', () => {
    expect(shownName('')).toBe('?');
    expect(shownName(undefined)).toBe('?');
    expect(shownName('\u200b\n')).toBe('?');
  });

  it('does not split a character made of two code units', () => {
    expect(shownName('😀'.repeat(30), 5)).toBe('😀😀😀😀…');
  });
});

describe('the current line', () => {
  const lines = [{ start: 0 }, { start: 6.4 }, { start: 11.4 }];

  it('is the last line that has begun', () => {
    expect(lineAt(lines, 0)).toBe(0);
    expect(lineAt(lines, 6.3)).toBe(0);
    expect(lineAt(lines, 6.4)).toBe(1);
    expect(lineAt(lines, 60)).toBe(2);
  });

  it('is none before the first line begins', () => {
    expect(lineAt([{ start: 2 }], 0)).toBe(-1);
    expect(lineAt([], 5)).toBe(-1);
  });
});

describe('small text helpers', () => {
  it('picks the line with the most capitals as the loudest', () => {
    const lines = [{ caption: 'Kick-off on CAT.' }, { caption: 'NEW LOW! Sellers pile in.' }, { caption: 'Full time.' }];
    expect(loudestLine(lines)?.caption).toBe('NEW LOW! Sellers pile in.');
    expect(loudestLine([])).toBeUndefined();
  });

  it('writes audio time as m:ss', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(46.9)).toBe('0:46');
    expect(clock(125)).toBe('2:05');
    expect(clock(-3)).toBe('0:00');
  });

  it('counts with the right word and thousands commas', () => {
    expect(plural(1, 'trade', 'trades')).toBe('1 trade');
    expect(plural(5432, 'trade', 'trades')).toBe('5,432 trades');
    expect(plural(0, 'trade', 'trades')).toBe('0 trades');
  });
});

describe('what the clip page says was fetched', () => {
  it.each(readdirSync('samples'))('%s: the counts match its trade record', (name) => {
    const record = JSON.parse(readFileSync(`records/${name}.json`, 'utf8')) as TradeRecord;
    const clip = JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as ClipData;
    const facts = factsOf(record);
    expect(facts.trades + facts.leadInTrades).toBe(record.trades.length);
    expect(facts.trades).toBe(record.trades.filter((t) => t.ts >= record.window.from && t.ts <= record.window.to).length);
    expect(facts.candles).toBe(record.candles.length);
    expect(facts.liquidityFromApi + facts.liquidityFromChain).toBe(record.liquidity.length);
    expect(facts.api).toBe(clip.source);
    expect(facts.candleSeconds).toBe(record.source.candleSeconds);
  });

  it('collapse-cat has the 5,432 trades its commentary speaks of', () => {
    const record = JSON.parse(readFileSync('records/collapse-cat.json', 'utf8')) as TradeRecord;
    expect(factsOf(record).trades).toBe(5432);
  });
});
