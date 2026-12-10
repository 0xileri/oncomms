import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLine } from '../src/core/check';
import type { ClipData } from '../src/core/clip-types';
import type { EventFacts } from '../src/core/facts';

const samples = readdirSync('samples');
const facts: EventFacts = { id: 'e', type: 'big_sell', time: '12:00:00', what: 'A big sell.', facts: { 'trade size': '$5,000' } };

describe('no line names a person or a motive', () => {
  it.each([
    'The dev dumps $5,000 on the crowd.',
    'A $5,000 sell, and this looks like a rug.',
    'Insiders take $5,000 off the table.',
    'A deliberate $5,000 sell to trap the buyers.',
    'A $5,000 sell. You should sell now.',
  ])('rejects: %s', (line) => {
    expect(checkLine(line, facts).ok).toBe(false);
  });

  it('accepts the same event described as what happened', () => {
    expect(checkLine('One wallet sells $5,000 in a single trade.', facts).ok).toBe(true);
  });

  it.each(samples)('%s: no published line makes an identity, intent or advice claim', (name) => {
    const clip = JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as ClipData;
    for (const line of clip.lines) {
      // Checked with no facts, so only the wording rules apply.
      const problems = checkLine(line.caption.replace(/[\d$%,.:]+/g, ' '), { ...facts, facts: {} }).problems;
      expect(problems.filter((p) => p.startsWith('claim about')), line.caption).toEqual([]);
    }
  });
});
