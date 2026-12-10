import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLine } from '../src/core/check';
import type { ClipData } from '../src/core/clip-types';
import { detect } from '../src/core/detect';
import { factsForClip } from '../src/core/facts';
import type { TradeRecord } from '../src/core/types';

/**
 * Every line of every sample clip, as published, is checked again against
 * the facts of its event, re-derived here from the stored trade record.
 */
const samples = readdirSync('samples');

describe('no number is invented', () => {
  it.each(samples)('%s: every line passes the number check', (name) => {
    const clip = JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as ClipData;
    const record = JSON.parse(readFileSync(`records/${name}.json`, 'utf8')) as TradeRecord;
    const facts = new Map(factsForClip(detect(record)).map((f) => [f.id, f]));
    expect(clip.lines.length).toBeGreaterThanOrEqual(3);
    for (const line of clip.lines) {
      const own = facts.get(line.eventId);
      expect(own, `line "${line.caption}" has no event`).toBeDefined();
      const result = checkLine(line.caption, own!);
      expect(result.problems, line.caption).toEqual([]);
    }
  });
});
