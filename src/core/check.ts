import type { EventFacts } from './facts';
import { findNumbers, strayDigits, type NumberToken, type TokenKind } from './speak';

export interface LineCheck {
  ok: boolean;
  problems: string[];
}

/** Words that let a number be rounded, and which way the true value must lie. */
const MARKERS: { re: RegExp; direction: 'below' | 'above' | 'either' }[] = [
  // "nearly 3,000" means the true value is a little below 3,000.
  { re: /\b(?:nearly|almost|just under|close to|not quite)\s*$/i, direction: 'below' },
  // "over 2,800" means the true value is a little above 2,800.
  { re: /\b(?:over|more than|just over|upwards of)\s*$/i, direction: 'above' },
  { re: /\b(?:about|around|roughly|some)\s*$/i, direction: 'either' },
];
const ROUNDING_TOLERANCE = 0.05;

/**
 * Words a line may not use: who a wallet belongs to, what anyone intended,
 * accusations, and advice. A line says what happened onchain and nothing more.
 */
const BANNED = new RegExp(
  String.raw`\b(?:` +
    [
      'dev', 'devs', 'developer', 'developers', 'team', 'founder', 'founders', 'creator', 'deployer', 'owner', 'insider', 'insiders',
      'scam', 'scams', 'scammer', 'scammers', 'scammed', 'rug', 'rugs', 'rugged', 'rugpull', 'rug pull', 'fraud', 'fraudster',
      'stole', 'stolen', 'steal', 'stealing', 'theft', 'thief', 'thieves', 'criminal', 'criminals', 'crime', 'ponzi', 'honeypot',
      'manipulat\\w*', 'wash trad\\w*', 'bot', 'bots', 'sniper', 'snipers', 'sybil',
      'on purpose', 'deliberate', 'deliberately', 'intentional', 'intentionally', 'planned', 'plotted', 'trap', 'trapped', 'lured',
      'cheat', 'cheats', 'cheated', 'cheating', 'liar', 'lied', 'lying', 'fake', 'faked',
      'buy now', 'sell now', 'should buy', 'should sell', 'guaranteed', 'financial advice', 'will moon', 'going to moon',
    ].join('|') +
    String.raw`)\b`,
  'i',
);

/** Numbers spelled out in words. The model must write digits so they can be checked. */
const NUMBER_WORDS =
  /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand|thousands|million|millions|billion|dozen|dozens|double|triple|half|halved|twice|thrice|tenfold)\b/i;

interface Allowed {
  kind: TokenKind;
  value: number;
}

function clockSeconds(hms: string): number {
  const [h, m, s] = hms.split(':').map(Number);
  return h! * 3600 + m! * 60 + (s ?? 0);
}

/** Every number a line about this event may contain. */
export function allowedNumbers(facts: EventFacts): Allowed[] {
  const out: Allowed[] = [];
  for (const display of Object.values(facts.facts)) {
    for (const t of findNumbers(display)) out.push({ kind: t.kind, value: t.value });
  }
  return out;
}

function matchesTime(t: NumberToken, facts: EventFacts): boolean {
  const event = clockSeconds(facts.time);
  // HH:MM:SS must match to the second; HH:MM names the minute the event fell in.
  return t.hasSeconds ? t.value === event : t.value === Math.floor(event / 60) * 60;
}

function markerBefore(line: string, t: NumberToken): 'below' | 'above' | 'either' | null {
  const before = line.slice(0, t.start);
  for (const m of MARKERS) if (m.re.test(before)) return m.direction;
  return null;
}

/**
 * Check one commentary line against the event it claims to describe.
 *
 * - An exact number must equal one of the event's facts.
 * - A rounded number needs a marker word, must be within 5% of a fact, and
 *   must round in the direction the word says.
 * - A time must be the event's own time.
 * - A line about an event that has numbers must state at least one of them.
 * - No spelled-out numbers, no stray digits, no identity, intent or advice.
 */
export function checkLine(line: string, facts: EventFacts): LineCheck {
  const problems: string[] = [];
  const allowed = allowedNumbers(facts);
  let stated = 0;

  for (const t of findNumbers(line)) {
    if (t.kind === 'time') {
      if (!matchesTime(t, facts)) problems.push(`time ${t.text} is not this event's time (${facts.time})`);
      else stated++;
      continue;
    }
    const sameKind = allowed.filter((a) => a.kind === t.kind);
    if (sameKind.some((a) => a.value === t.value)) {
      stated++;
      continue;
    }
    const direction = markerBefore(line, t);
    if (direction) {
      const fits = sameKind.some((a) => {
        if (a.value === 0) return false;
        const off = (t.value - a.value) / a.value;
        if (Math.abs(off) > ROUNDING_TOLERANCE) return false;
        if (direction === 'below') return a.value < t.value;
        if (direction === 'above') return a.value > t.value;
        return true;
      });
      if (fits) {
        stated++;
        continue;
      }
      problems.push(`rounded number ${t.text} is not within 5% of a fact in the stated direction`);
      continue;
    }
    problems.push(`number ${t.text} is not a fact of this event`);
  }

  // A line has to say something checkable about its event.
  if (allowed.length > 0 && stated === 0) problems.push("the line states none of this event's numbers or its time; include at least one");

  for (const s of strayDigits(line)) problems.push(`unreadable number form "${s}"`);
  const word = NUMBER_WORDS.exec(line);
  if (word) problems.push(`number written in words ("${word[0]}"); numbers must be digits`);
  const banned = BANNED.exec(line);
  if (banned) problems.push(`claim about identity, intent or advice ("${banned[0]}")`);
  if (line.trim().length === 0) problems.push('empty line');

  return { ok: problems.length === 0, problems };
}
