import { readFileSync } from 'node:fs';
import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { checkLine } from '../src/core/check';
import { detect } from '../src/core/detect';
import { factsForClip, plainLine } from '../src/core/facts';
import { STYLE_GUIDE, writeScript } from '../src/core/script';
import type { EventList, TradeRecord } from '../src/core/types';

const record = JSON.parse(readFileSync('records/pull-demoncoin.json', 'utf8')) as TradeRecord;
const list: EventList = detect(record, { version: 2 });
const facts = factsForClip(list);
const good = (): { event_id: string; text: string }[] => facts.map((f) => ({ event_id: f.id, text: plainLine(f)! }));
const fullTime = facts.find((f) => f.type === 'full_time')!;
/** A line in the model's own style that the check does not allow: "kick-off" outside the kick-off event. */
const BAD = 'Full time. All the way back to where it was at kick-off.';

type Answer = { event_id: string; text: string }[] | Error;

/** A model that answers from a list, one entry per call, and remembers what it was asked. */
function fake(answers: Answer[]) {
  const calls: { body: Anthropic.MessageCreateParams; options?: { signal?: AbortSignal; timeout?: number; maxRetries?: number } }[] = [];
  const client = {
    messages: {
      parse: async (body: Anthropic.MessageCreateParams, options?: { signal?: AbortSignal }) => {
        calls.push({ body: { ...body, messages: structuredClone(body.messages) }, options });
        const next = answers[Math.min(calls.length - 1, answers.length - 1)]!;
        if (next instanceof Error) throw next;
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ lines: next }) }], parsed_output: { lines: next } };
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

const withBadFullTime = (): Answer => good().map((l) => (l.event_id === fullTime.id ? { ...l, text: BAD } : l));

describe('the script prompt', () => {
  it('states every rule the check enforces', () => {
    for (const rule of [
      '14 words and 80 characters',
      'belongs to the line for the kick-off event and to no other line',
      'belong to the line for the full time event and to no other line',
      'No quantity words at all',
      'Never turn a number into a bound',
      'Keep the unit a fact is given in',
      'before the exact fact',
      'Do not place it against another event',
      'do not describe it through the other side',
    ]) {
      expect(STYLE_GUIDE, rule).toContain(rule);
    }
  });

  it('does not use, in its own examples of good lines, wording the check rejects', () => {
    expect(BAD).toMatch(/kick-off/);
    expect(checkLine(BAD, fullTime).ok).toBe(false);
    expect(checkLine('15 buys in a row.', { id: 'buy_run-1', type: 'buy_run', time: '17:00:00', what: '', facts: { 'trades in a row': '15' } }).ok).toBe(true);
  });

  it('tells the model how to write a symbol that would not read as a name', async () => {
    const { client, calls } = fake([good()]);
    await writeScript({ ...list, token: { ...list.token, symbol: 'dev' } }, { client });
    expect(JSON.stringify(calls[0]!.body.messages[0])).toContain('When you name it, write \\"DEV\\".');
    const plain = fake([good()]);
    await writeScript(list, { client: plain.client });
    expect(JSON.stringify(plain.calls[0]!.body.messages[0])).not.toContain('When you name it');
  });
});

describe('writing a script', () => {
  it('takes lines that pass in one call', async () => {
    const { client, calls } = fake([good()]);
    const script = await writeScript(list, { client });
    expect(calls).toHaveLength(1);
    expect(script.attempts).toBe(1);
    expect(script.lines.map((l) => l.eventId)).toEqual(facts.map((f) => f.id));
    expect(script.dropped).toEqual([]);
    expect(script.templated).toBeUndefined();
  });

  it('asks again for a line that fails, naming what was wrong', async () => {
    const { client, calls } = fake([withBadFullTime(), [{ event_id: fullTime.id, text: plainLine(fullTime)! }]]);
    const script = await writeScript(list, { client });
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1]!.body.messages.at(-1))).toMatch(/kick-off event only/);
    expect(script.lines).toHaveLength(facts.length);
    expect(script.templated).toBeUndefined();
  });

  it('never loses a moment: a line that keeps failing is replaced by the plain line from its facts', async () => {
    const { client, calls } = fake([withBadFullTime()]);
    const script = await writeScript(list, { client });
    expect(calls).toHaveLength(3);
    expect(script.lines.map((l) => l.eventId)).toEqual(facts.map((f) => f.id));
    const last = script.lines.at(-1)!;
    expect(last.caption).toBe(plainLine(fullTime));
    expect(checkLine(last.caption, fullTime).ok).toBe(true);
    expect(last.spoken).not.toMatch(/\d/);
    expect(script.dropped).toEqual([]);
    expect(script.templated).toEqual([{ eventId: fullTime.id, lastAttempt: BAD, problems: expect.arrayContaining([expect.stringMatching(/kick-off/)]) }]);
  });

  it('keeps the lines it has when a rewrite fails', async () => {
    const { client, calls } = fake([withBadFullTime(), new Error('529 overloaded')]);
    const script = await writeScript(list, { client });
    expect(calls).toHaveLength(2);
    expect(script.lines).toHaveLength(facts.length);
    expect(script.stopped).toMatch(/529 overloaded/);
    expect(script.templated?.map((t) => t.eventId)).toEqual([fullTime.id]);
  });

  it('fails when the first call fails', async () => {
    const { client } = fake([new Error('529 overloaded')]);
    await expect(writeScript(list, { client })).rejects.toThrow(/529/);
  });
});

describe('a script that is out of time', () => {
  it('makes no model call once it was given up', async () => {
    const stop = new AbortController();
    stop.abort();
    const { client, calls } = fake([good()]);
    await expect(writeScript(list, { client, signal: stop.signal })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('stops between rounds, and hands the signal to every call', async () => {
    const stop = new AbortController();
    const { client, calls } = fake([withBadFullTime()]);
    const parse = client.messages.parse.bind(client.messages);
    client.messages.parse = (async (...args: Parameters<typeof parse>) => {
      const out = await parse(...args);
      stop.abort();
      return out;
    }) as typeof client.messages.parse;
    await expect(writeScript(list, { client, signal: stop.signal })).rejects.toThrow();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.options?.signal).toBe(stop.signal);
  });

  it('does not begin a rewrite it has no time for', async () => {
    const { client, calls } = fake([withBadFullTime()]);
    const script = await writeScript(list, { client, deadline: Date.now() + 5_000 });
    expect(calls).toHaveLength(1);
    expect(script.stopped).toMatch(/no time left/);
    expect(script.lines).toHaveLength(facts.length);
  });

  it('gives a rewrite only the time that is left, with no second try', async () => {
    const { client, calls } = fake([withBadFullTime(), good()]);
    await writeScript(list, { client, deadline: Date.now() + 60_000 });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.options?.timeout).toBeUndefined();
    expect(calls[1]!.options?.maxRetries).toBe(0);
    expect(calls[1]!.options?.timeout).toBeGreaterThan(40_000);
    expect(calls[1]!.options?.timeout).toBeLessThanOrEqual(50_000);
  });
});
