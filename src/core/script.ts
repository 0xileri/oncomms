import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { checkLine } from './check';
import { factsForClip, type EventFacts } from './facts';
import { toSpoken } from './speak';
import type { EventList } from './types';

export interface ScriptLine {
  eventId: string;
  /** UTC time of the event, epoch seconds. */
  ts: number;
  /** Transactions the line was written from. */
  sigs: string[];
  /** The line as shown on screen, numbers in digits. */
  caption: string;
  /** The line as the voice reads it, numbers in words. */
  spoken: string;
}

export interface Script {
  model: string;
  lines: ScriptLine[];
  /** Events that ended with no acceptable line, and why. */
  dropped: { eventId: string; lastAttempt: string; problems: string[] }[];
  /** How many model calls it took. */
  attempts: number;
}

export interface ScriptOptions {
  client?: Anthropic;
  model?: string;
  /** Rounds of rewriting for lines that fail the check. */
  maxRewrites?: number;
}

const Output = z.object({
  lines: z.array(z.object({ event_id: z.string(), text: z.string() })),
});

export const STYLE_GUIDE = `You are the commentator for On Comms. You call the trading in a Solana token's pool the way a football commentator calls a match: live, vivid, and fair. Your lines are voiced over a chart and shown as captions, and viewers can click any line to open the transaction behind it. That is why everything you say has to be exactly true.

You get a list of events from one window of trading, in time order. Write one line for each event, in the same order, as one continuous piece of commentary that builds.

Voice
- Short lines: at most 14 words each, and shorter is better. The whole piece has to be spoken in about 45 seconds, and every number takes a long time to say out loud ("$28,806" is eight words).
- At most 2 numbers in a line. Pick the ones that carry the story and leave the rest out.
- Mention a clock time in at most one line of the whole piece: the biggest moment. Use HH:MM there unless the exact second is the point.
- Football language for the action: kick-off, the crowd, the turnstiles, possession, a shot, a counter-attack, the pitch, the final whistle. Use it where it fits the event; do not force it into every line.
- Shape the whole piece. Open by setting the scene. Build tension in the line before the biggest moment, while still stating that event's fact. At the biggest moment, shout: capitals and exclamation marks are welcome there, and only there. Close dry and short on the "full time" event.
- An original voice. Do not imitate or name any real commentator, club, player or broadcaster.

Truth
- Each event comes with its facts. Those are the only numbers you may use in that event's line, and you may only use them for what they measure.
- Write every number in digits, exactly as given: 2,816 and $13,940 and 39.1% and 17:28:14. Never spell a number out in words, and avoid "half", "double", "twice", "dozen" and the like. Code turns your digits into spoken words afterwards.
- You may round a number only by putting one of these words directly before it: nearly, almost, just under, over, more than, about, around. The rounded number must be within 5% of the fact, and on the correct side: "nearly 2,900" for 2,816, "over 2,800" for 2,816.
- The only clock time you may mention in a line is that event's own time, as HH:MM:SS or HH:MM. Times are UTC.
- You do not have to use every fact, but every line must state at least one of its event's numbers. Only an event with no facts may have a line without a number. Never write a line that is only atmosphere.
- Say what happened, never who did it or why. You do not know who owns a wallet or what anyone intended. Do not use words such as developer, team, insider, bot, scam, rug, fraud, stole, fake, trap, planned, or deliberately. "One wallet" and "a single transaction" are the right register.
- No advice and no predictions. You are describing a match that has been played.

Return one line for every event id you were given.`;

function eventBlock(facts: EventFacts[]): string {
  return facts
    .map((f) => {
      const numbers = Object.entries(f.facts)
        .map(([label, value]) => `    - ${label}: ${value}`)
        .join('\n');
      return `- id: ${f.id}\n  time: ${f.time}\n  what: ${f.what}\n  facts:\n${numbers || '    (none)'}`;
    })
    .join('\n');
}

/**
 * Write the commentary for a clip. Every line is checked against its event;
 * a line that fails is rewritten, and dropped if it still fails.
 */
export async function writeScript(list: EventList, opts: ScriptOptions = {}): Promise<Script> {
  const facts = factsForClip(list);
  const byId = new Map(facts.map((f) => [f.id, f]));
  const events = new Map(list.events.map((e) => [e.id, e]));
  const model = opts.model ?? process.env.ONCOMMS_SCRIPT_MODEL ?? 'claude-opus-5-5';
  const client =
    opts.client ??
    new Anthropic({
      ...(process.env.ONCOMMS_LLM_BASE_URL ? { baseURL: process.env.ONCOMMS_LLM_BASE_URL } : {}),
      ...(process.env.ONCOMMS_LLM_API_KEY ? { apiKey: process.env.ONCOMMS_LLM_API_KEY } : {}),
    });
  const maxRewrites = opts.maxRewrites ?? 2;

  const messages: Anthropic.MessageParam[] = [
    {
      role: 'user',
      content: `Token: ${list.token.symbol}\n\nEvents, in time order:\n${eventBlock(facts)}`,
    },
  ];

  const accepted = new Map<string, string>();
  const failing = new Map<string, { text: string; problems: string[] }>();
  let attempts = 0;

  for (let round = 0; round <= maxRewrites; round++) {
    attempts++;
    const response = await client.messages.parse({
      model,
      max_tokens: 16000,
      system: STYLE_GUIDE,
      messages,
      output_config: { format: zodOutputFormat(Output) },
    });
    if (response.stop_reason === 'refusal') throw new Error('The script model declined to write this script');
    const parsed = response.parsed_output;
    if (!parsed) throw new Error('The script model did not return a readable script');

    failing.clear();
    for (const line of parsed.lines) {
      const f = byId.get(line.event_id);
      if (!f || accepted.has(line.event_id)) continue;
      const result = checkLine(line.text, f);
      if (result.ok) accepted.set(line.event_id, line.text.trim());
      else failing.set(line.event_id, { text: line.text, problems: result.problems });
    }
    for (const f of facts) {
      if (!accepted.has(f.id) && !failing.has(f.id)) failing.set(f.id, { text: '', problems: ['no line was returned for this event'] });
    }
    if (failing.size === 0) break;

    messages.push({ role: 'assistant', content: response.content });
    messages.push({
      role: 'user',
      content:
        `These lines did not pass the fact check. Rewrite only these, keeping the same ids and the flow of the piece. ` +
        `Return just the rewritten lines.\n\n` +
        [...failing.entries()]
          .map(([id, v]) => `- ${id}: "${v.text}"\n  problems: ${v.problems.join('; ')}`)
          .join('\n'),
    });
  }

  const lines: ScriptLine[] = facts
    .filter((f) => accepted.has(f.id))
    .map((f) => {
      const e = events.get(f.id)!;
      const caption = accepted.get(f.id)!;
      return { eventId: f.id, ts: e.ts, sigs: e.sigs, caption, spoken: toSpoken(caption) };
    });

  return {
    model,
    lines,
    dropped: [...failing.entries()].map(([eventId, v]) => ({ eventId, lastAttempt: v.text, problems: v.problems })),
    attempts,
  };
}
