import type { EventFacts } from './facts';
import { findNumbers, strayDigits, symbolSpans, type NumberToken, type TokenKind } from './speak';

export interface LineCheck {
  ok: boolean;
  problems: string[];
}

export interface CheckOptions {
  /**
   * Which rules to apply. Defaults to the version the facts carry, or the
   * current rules. Version 1 is the check as it was when the first clips were
   * made: their captions passed it and are still held to it, not to rules
   * written afterwards.
   */
  version?: 1 | 2;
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
 * Words that turn a number into a bound ("fewer than 120", "at least 120",
 * "120 or more"). A bound says less than the fact does and can be true of
 * many values, so it cannot be checked the way a stated number can.
 */
const HEDGE_BEFORE =
  /\b(?:fewer than|less than|no more than|no fewer than|no less than|(?<!just )under|below|beneath|at least|at most|up to|as many as|as much as|as few as|as little as|a minimum of|a maximum of|north of|south of|shy of|short of|barely|only just)\s*$/i;
const HEDGE_AFTER = /^\s*(?:or more|or fewer|or less|or so|or thereabouts|and counting|and change|give or take|plus\b|-plus\b|\+|-odd\b|odd\b|-ish\b|ish\b)/i;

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

/**
 * The same for lines checked under the current rules: every form of those
 * words, and more of them. The first list is kept as it was for the clips
 * that were checked with it.
 */
const BANNED_NOW = new RegExp(
  BANNED.source.slice(0, -String.raw`)\b`.length) +
    '|' +
    [
      'deployer\\w*', 'creator\\w*', 'owner\\w*', 'founder\\w*', 'insider\\w*', 'rug\\w*', 'scam\\w*', 'fraud\\w*', 'snip(?:e|es|ed|ing|er|ers)', 'bott(?:ed|ing)',
      'guarantee\\w*', 'pump and dump', 'whales?', 'hack\\w*', 'exploit\\w*', 'to the moon', 'buy the dip', 'get in now', 'get out now',
      '(?:he|she|they|someone|somebody) knew', 'd[-. ]e[-. ]v',
    ].join('|') +
    String.raw`)\b`,
  'i',
);

/** Characters that cannot be seen and can split a word the lists above look for. */
const HIDDEN = /[\u00AD\u200B-\u200F\u2028-\u202F\u2060-\u2064\uFEFF]/;
/** A letter that is not Latin (it can pass for one), or a numeral that is not one of the digits 0 to 9. */
const FOREIGN_LETTER = /[^\p{Script=Latin}\P{L}]/u;
const FOREIGN_NUMERAL = /[^\P{N}0-9]/u;

/**
 * Words straight after a number that change what it means: a percentage
 * written as a word, a multiplier, a scale, a unit of time no fact is given
 * in, or half of the day. "45 percent" would otherwise be read as the plain
 * number 45, and "$950 K" as $950.
 */
const CHANGES_AFTER = /^\s*-?(?:(?:percent|per cent|pct|times|fold|k|m|mm|bn|b|grand|mil|hours?|hrs?|days?|weeks?|am|pm)\b|a\.m\.|p\.m\.)/i;

/** What a plain number counts, from the noun that follows it in a line. */
const UNIT_WORDS: { unit: string; re: RegExp }[] = [
  { unit: 'wallets', re: /^(?:wallets?|traders?|holders?|address(?:es)?|accounts?|buyers?|sellers?|players?|people|punters?|fans?)$/i },
  { unit: 'trades', re: /^(?:trades?|buys?|sells?|sales?|swaps?|transactions?|txs?|orders?|purchases?|shots?)$/i },
  { unit: 'seconds', re: /^(?:seconds?|secs?)$/i },
  { unit: 'minutes', re: /^(?:minutes?|mins?)$/i },
  { unit: 'LP tokens', re: /^(?:tokens?|lp)$/i },
];
/** Words that may stand between a number and the noun it counts. */
const BEFORE_UNIT = /^\s+(?:(?:different|unique|separate|distinct|straight|consecutive|more|other|new|big|small|quick|fresh|whole|full|long|short|lp)\s+)?([a-z]+)/i;

/** What a fact counts, from its label. Null for a fact that is not a count of one of the listed things. */
function unitOfFact(label: string): string | null {
  // 'trades by that wallet' counts trades: only a label about wallets, in the plural, counts wallets.
  if (/\bwallets\b/.test(label)) return 'wallets';
  if (/^seconds\b/.test(label)) return 'seconds';
  if (/^minutes\b/.test(label)) return 'minutes';
  if (/\bLP tokens\b/.test(label)) return 'LP tokens';
  if (/\b(?:trades|buys|sells)\b/.test(label)) return 'trades';
  return null;
}

/**
 * Wording that states there were none of something, in a line about counts
 * that can show otherwise. A run and a quiet spell are without the other
 * side by definition, so this is held only against the other events.
 */
const NONE_OF = /\b(?:no|zero|without|not a single|nor any|never a)\b[^.,;:!?]{0,12}?\b(?:buyers?|sellers?|buys?|sells?|sales?|wallets?|trades?)\b/i;
const NONE_IS_A_FACT: EventFacts['type'][] = ['buy_run', 'sell_run', 'quiet'];

/** Numbers spelled out in words. The model must write digits so they can be checked. */
const NUMBER_WORDS =
  /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand|thousands|million|millions|billion|dozen|dozens|double|triple|half|halved|twice|thrice|tenfold)\b/i;

/**
 * The same, plus every form of those words ("doubled", "halving") and words
 * that state a share or a count without a number ("most", "a third",
 * "every"). None of them can be held against a fact.
 */
const QUANTITY_WORDS = new RegExp(
  String.raw`\b(?:` +
    [
      'zero', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
      'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
      'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
      'hundreds?', 'thousands?', 'millions?', 'billions?', 'trillions?', 'dozens?', 'scores of',
      'doubl\\w*', 'tripl\\w*', 'trebl\\w*', 'quadrupl\\w*', 'half', 'halv\\w*', 'quarters?', 'thirds?', 'fifths?', 'tenths?',
      'twice', 'thrice', '(?:two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|many)fold',
      'most', 'majority', 'minority', 'every', 'everyone', 'everybody', 'nobody', 'no one', 'none',
      'several', 'couple', 'handful', 'countless', 'numerous', 'both', 'lone', 'pair', 'trio',
    ].join('|') +
    String.raw`)\b`,
  'i',
);

/** Names for the start and the end of the match. Each belongs to one event. */
const KICKOFF_WORDS = /\bkick(?:s|ed|ing)?[- ]?off\b/i;
const FULL_TIME_WORDS = /\bfull[- ]?time\b|\bfinal whistle\b/i;

/**
 * Wording that places this event against another one in time or in size. An
 * event's facts say nothing about the other event, so it cannot be checked.
 * "45 seconds later" is fine when 45 is a fact: the number check covers it.
 */
const RELATIVE_WORDS =
  /\bsame (?:second|minute|moment|instant|block)\b|\b(?:a|one) (?:second|minute|moment) (?:later|earlier|after|before)\b|(?<!\d\s)\b(?:seconds|minutes|moments) (?:later|earlier)\b|\b(?:biggest|largest|highest|lowest|longest|heaviest|best|worst)\b[^.!?]*\b(?:yet|so far)\b/i;

const MAX_WORDS = 14;
const MAX_CHARACTERS = 80;

/**
 * Pairs of opposite meanings a fact can carry, and the words that state each
 * side. A number that belongs to one side may not be written next to a word
 * for the other: a fall is not "up", wallets that sold are not "buyers".
 */
interface Axis {
  name: string;
  sides: [Side, Side];
}
interface Side {
  /** How the side is named in a problem message. */
  name: string;
  /** Fact labels that are on this side. */
  label: RegExp;
  /** Event types whose every fact is on this side. */
  types: EventFacts['type'][];
  /** Words in a line that state this side. */
  words: RegExp;
}
const AXES: Axis[] = [
  {
    name: 'direction',
    sides: [
      {
        name: 'a rise',
        label: /\brise\b/,
        types: ['new_high', 'comeback'],
        words:
          /\b(?:up|rise[sn]?|rose|rising|gain(?:s|ed|ing)?|climb(?:s|ed|ing)?|higher|jump(?:s|ed|ing)?|surg(?:e|es|ed|ing)|soar(?:s|ed|ing)?|rall(?:y|ies|ied|ying)|above|rocket(?:s|ed|ing)?|leap(?:s|t|ed|ing)?|pump(?:s|ed|ing)?|recover\w*|rebound\w*|bounc\w*|increas(?:e|es|ed|ing)|spik(?:e|es|ed|ing)|in the green|(?:w[io]n|wins|winning|claw(?:s|ed|ing)?) back)\b/gi,
      },
      {
        name: 'a fall',
        label: /\bfall\b/,
        types: ['new_low'],
        words:
          /\b(?:down|fall(?:s|en|ing)?|fell|drop(?:s|ped|ping)?|lower|slid(?:e|es|ing)?|s[ai]nk(?:s|ing)?|sunk|plung(?:e|es|ed|ing)|crash(?:es|ed|ing)?|tumbl(?:e|es|ed|ing)|below|beneath|dump(?:s|ed|ing)?|los(?:e|es|t|ing)|shed(?:s|ding)?|collaps(?:e|es|ed|ing)|declin(?:e|es|ed|ing)|dip(?:s|ped|ping)?|slump(?:s|ed|ing)?|slip(?:s|ped|ping)?|in the red|(?:giv(?:e|es|en|ing)|gave|cough(?:s|ed|ing)?) up)\b/gi,
      },
    ],
  },
  {
    name: 'side',
    sides: [
      {
        name: 'buying',
        label: /\b(?:bought|buys?)\b/,
        types: ['big_buy', 'buy_run'],
        words: /\b(?:buy(?:s|ing|er|ers)?|bought|purchas(?:e|es|ed|ing)|bid(?:s|ding)?)\b/gi,
      },
      {
        name: 'selling',
        label: /\b(?:sold|sells?)\b/,
        types: ['big_sell', 'sell_run'],
        words: /\b(?:sell(?:s|ing|er|ers)?|sold|sales?|exit(?:s|ed|ing)?|offload(?:s|ed|ing)?|cash(?:es|ed|ing)? out)\b/gi,
      },
    ],
  },
  {
    name: 'liquidity',
    sides: [
      {
        name: 'liquidity added',
        label: /\badded\b/,
        types: ['liquidity_add'],
        words: /\b(?:add(?:s|ed|ing)?|deposit(?:s|ed|ing)?|inject(?:s|ed|ing)?|pour(?:s|ed|ing)?)\b/gi,
      },
      {
        name: 'liquidity removed',
        label: /\bremoved\b/,
        types: ['liquidity_remove'],
        words: /\b(?:remov(?:e|es|ed|ing)|pull(?:s|ed|ing)?|withdr(?:aw|aws|ew|awn|awing)|drain(?:s|ed|ing)?|yank(?:s|ed|ing)?|gone)\b/gi,
      },
    ],
  },
];

/** Where one part of a sentence ends and the next begins. A word is only held against a number in its own part. */
const PART_BREAK = /[,;:.!?…()—–]|\s-\s|\b(?:and|but|while|whilst|against|versus|vs|yet|then|before|after)\b/gi;

/**
 * A side word that is denied states the other side: "without a sell" and
 * "not a buyer in sight" say which way the trading went, "no recovery" says
 * the price stayed down, and "not down" says it did not fall.
 */
const NEGATED = /(?:\b(?:no|not|without|never|cannot|nor|neither)|n['’]t)(?:\s+(?:a|an|any|one|single|more|the))*\s+$/i;

interface Allowed {
  kind: TokenKind;
  value: number;
  label: string;
}

function clockSeconds(hms: string): number {
  const [h, m, s] = hms.split(':').map(Number);
  return h! * 3600 + m! * 60 + (s ?? 0);
}

/** Every number a line about this event may contain, with the fact it comes from. */
export function allowedNumbers(facts: EventFacts): Allowed[] {
  const out: Allowed[] = [];
  for (const [label, display] of Object.entries(facts.facts)) {
    for (const t of findNumbers(display)) out.push({ kind: t.kind, value: t.value, label });
  }
  return out;
}

function matchesTime(t: NumberToken, facts: EventFacts): boolean {
  const event = clockSeconds(facts.time);
  // HH:MM:SS must match to the second; HH:MM names the minute the event fell in.
  return t.hasSeconds ? t.value === event : t.value === Math.floor(event / 60) * 60;
}

/**
 * The words that hedge a number into a bound, if any. "up to" in front of a
 * percentage is a direction when it follows other words in its sentence
 * ("climbs up to 68.8%", "buy share up to 84%"), and a bound when it opens
 * one ("Up to 84% of trades").
 */
function hedgeAround(line: string, t: NumberToken): string | null {
  const before = HEDGE_BEFORE.exec(line.slice(0, t.start));
  if (before) {
    const hedge = before[0].trim();
    const direction = /^up to$/i.test(hedge) && t.kind === 'percent' && /\w\s+$/.test(line.slice(0, before.index));
    if (!direction) return hedge;
  }
  return HEDGE_AFTER.exec(line.slice(t.end))?.[0].trim() ?? null;
}

function markerBefore(line: string, t: NumberToken): 'below' | 'above' | 'either' | null {
  const before = line.slice(0, t.start);
  for (const m of MARKERS) if (m.re.test(before)) return m.direction;
  return null;
}

/** Whether a fact is close enough to a rounded number, on the side the marker word says. */
function roundsTo(a: Allowed, t: NumberToken, direction: 'below' | 'above' | 'either'): boolean {
  if (a.value === 0) return false;
  const off = (t.value - a.value) / a.value;
  if (Math.abs(off) > ROUNDING_TOLERANCE) return false;
  if (direction === 'below') return a.value < t.value;
  if (direction === 'above') return a.value > t.value;
  return true;
}

/**
 * Check one commentary line against the event it claims to describe.
 *
 * - An exact number must equal one of the event's facts.
 * - A rounded number needs a marker word, must be within 5% of a fact, and
 *   must round in the direction the word says.
 * - A number may not be hedged into a bound ("fewer than", "at least").
 * - A number may not sit next to a word for the opposite of what it measures.
 * - A time must be the event's own time.
 * - A line about an event that has numbers must state at least one of them.
 * - No quantities in words, no stray digits, no identity, intent or advice,
 *   no "kick-off" or "full time" on another event, no claims about how the
 *   event sits against others, and no more than 14 words or 80 characters.
 *
 * The token's own symbol is a name: digits or listed words inside it are not
 * held against the line.
 */
export function checkLine(line: string, facts: EventFacts, opts: CheckOptions = {}): LineCheck {
  const version = opts.version ?? facts.version ?? 2;
  return version === 1 ? checkLineV1(line, facts) : checkLineV2(line, facts);
}

/**
 * How a line should write the token's symbol so that it is read as a name:
 * a symbol that is only a number as "the 67 token", and a lower-case symbol
 * that is also a listed word ("dev", "half") or a number form ("x2") in
 * capitals. Every other symbol is written as it is.
 */
export function nameInLine(symbol: string): string {
  if (/^\d[\d.,]*$/.test(symbol)) return `the ${symbol} token`;
  const passes = (form: string): boolean =>
    checkLineV2(`Kick-off on ${form}.`, { id: 'kickoff-1', type: 'kickoff', time: '00:00:00', what: '', facts: {}, symbol }).ok;
  if (passes(symbol)) return symbol;
  const capitals = symbol.toUpperCase();
  return passes(capitals) ? capitals : symbol;
}

/** The line with the token's symbol blanked out, same length, so positions still match. */
function withoutSymbol(line: string, symbol: string | undefined): string {
  let out = line;
  for (const s of symbolSpans(line, symbol)) out = out.slice(0, s.start) + '_'.repeat(s.end - s.start) + out.slice(s.end);
  return out;
}

function checkLineV2(original: string, facts: EventFacts): LineCheck {
  const problems: string[] = [];
  const line = withoutSymbol(original, facts.symbol);
  const allowed = allowedNumbers(facts);
  const tokens = findNumbers(line);
  let stated = 0;

  // The line with its numbers blanked, so a "." or "," inside a number does not end a part.
  let plain = line;
  for (const t of tokens) plain = plain.slice(0, t.start) + ' '.repeat(t.end - t.start) + plain.slice(t.end);
  const breaks = [...plain.matchAll(PART_BREAK)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
  const partOf = (t: NumberToken): { start: number; end: number } => ({
    start: breaks.filter((b) => b.end <= t.start).reduce((m, b) => Math.max(m, b.end), 0),
    end: breaks.filter((b) => b.start >= t.end).reduce((m, b) => Math.min(m, b.start), plain.length),
  });

  /** Which facts each stated number was matched to, for the rules that look at two numbers together. */
  const statedAs: { t: NumberToken; matched: Allowed[] }[] = [];

  for (const [n, t] of tokens.entries()) {
    // A sign states a direction, and a word after the number can change what it is: neither is read as part of it.
    const sign = /[+\-\u2212\u2013]/.test(line[t.start - 1] ?? '') && !/\w/.test(line[t.start - 2] ?? '');
    if (sign) problems.push(`"${line[t.start - 1]}${t.text}": a sign in front of a number states a direction; say it in words`);
    const changes = CHANGES_AFTER.exec(line.slice(t.end));
    if (changes) problems.push(`"${changes[0].trim()}" after ${t.text} changes what the number means; write only what the fact says`);
    const last = tokens[n - 1];
    if (last && /^\s+$/.test(line.slice(last.end, t.start))) problems.push(`${last.text} and ${t.text} stand side by side and can be read as one number`);
    if (sign || changes) continue;

    if (t.kind === 'time') {
      if (!matchesTime(t, facts)) problems.push(`time ${t.text} is not this event's time (${facts.time})`);
      else stated++;
      continue;
    }
    const hedge = hedgeAround(line, t);
    if (hedge) {
      problems.push(`"${hedge}" turns ${t.text} into a bound; state the fact itself, or round it with nearly, over or about`);
      continue;
    }
    const sameKind = allowed.filter((a) => a.kind === t.kind);
    const direction = markerBefore(line, t);
    let matched: Allowed[];
    if (direction === 'below' || direction === 'above') {
      // "over 120" says the true number is not 120, so an exact fact does not fit it.
      matched = sameKind.filter((a) => roundsTo(a, t, direction));
      if (matched.length === 0) {
        problems.push(
          sameKind.some((a) => a.value === t.value)
            ? `${t.text} is the exact fact, so it cannot follow a rounding word; write it without one`
            : `rounded number ${t.text} is not within 5% of a fact in the stated direction`,
        );
        continue;
      }
    } else {
      matched = sameKind.filter((a) => a.value === t.value);
      if (matched.length === 0 && direction === 'either') {
        matched = sameKind.filter((a) => roundsTo(a, t, direction));
        if (matched.length === 0) {
          problems.push(`rounded number ${t.text} is not within 5% of a fact in the stated direction`);
          continue;
        }
      }
      if (matched.length === 0) {
        problems.push(`number ${t.text} is not a fact of this event`);
        continue;
      }
    }
    stated++;
    statedAs.push({ t, matched });

    // What a plain number counts, against the noun that follows it: trades are not wallets, minutes are not seconds.
    if (t.kind === 'number') {
      const noun = BEFORE_UNIT.exec(line.slice(t.end))?.[1] ?? '';
      const said = UNIT_WORDS.find((u) => u.re.test(noun))?.unit;
      const counted = [...new Set(matched.map((a) => unitOfFact(a.label)).filter((u): u is string => u !== null))];
      if (said && counted.length > 0 && !counted.includes(said)) {
        problems.push(`${t.text} counts ${counted.join(' or ')} in this event's facts, but the line says "${t.text} ${noun}"`);
      }
    }

    // What the number measures, against the words around it.
    const part = partOf(t);
    for (const axis of AXES) {
      const sideOf = (a: Allowed): Side | null => axis.sides.find((s) => s.types.includes(facts.type) || s.label.test(a.label)) ?? null;
      const own = sideOf(matched[0]!);
      if (!own || !matched.every((a) => sideOf(a) === own)) continue;
      const other = axis.sides.find((s) => s !== own)!;
      const wordsIn = (from: number, to: number): { start: number; end: number; distance: number; side: Side; word: string }[] => {
        const out: { start: number; end: number; distance: number; side: Side; word: string }[] = [];
        for (const side of axis.sides) {
          for (const m of plain.slice(from, to).matchAll(side.words)) {
            const start = from + m.index!;
            const end = start + m[0].length;
            // Read from the line with its digits in place, so a denial cannot reach across a number.
            const denied = NEGATED.test(line.slice(Math.max(from, breaks.filter((b) => b.end <= start).reduce((max, b) => Math.max(max, b.end), 0)), start));
            out.push({ start, end, distance: end <= t.start ? t.start - end : start - t.end, side: denied ? axis.sides.find((x) => x !== side)! : side, word: denied ? `not ${m[0]}` : m[0] });
          }
        }
        return out;
      };
      let found = wordsIn(part.start, part.end);
      // A rise or a fall, or liquidity in or out, stated in another part of the line still speaks about this number
      // when its own part says nothing either way. Buyers and sellers are often both in one line, each with its own number.
      if (found.length === 0 && axis.name !== 'side') found = wordsIn(0, plain.length);
      // A word inside a longer phrase belongs to the phrase: the "up" of "gives up" is not a rise.
      const near = found.filter((n) => !found.some((o) => o !== n && o.start <= n.start && o.end >= n.end && o.end - o.start > n.end - n.start));
      if (near.length === 0) continue;
      const closest = Math.min(...near.map((n) => n.distance));
      const nearest = near.filter((n) => n.distance === closest);
      if (nearest.every((n) => n.side === other)) {
        problems.push(`${t.text} is ${own.name} in this event's facts, but the line puts it next to "${nearest[0]!.word}"`);
      }
    }
  }

  // A flip has a before and an after: the line may not state them the other way round.
  if (facts.type === 'pressure_flip') {
    const only = (label: RegExp) => statedAs.find((x) => x.matched.length > 0 && x.matched.every((a) => label.test(a.label)));
    const before = only(/\bbefore$/);
    const after = only(/\bafter$/);
    const cue = (x: { t: NumberToken }): string => /\b(from|to)\s*$/i.exec(line.slice(0, x.t.start))?.[1]?.toLowerCase() ?? '';
    if (before && after) {
      const cues = [cue(before), cue(after)];
      const swapped = cues[0] === 'to' || cues[1] === 'from' || (cues[0] !== 'from' && cues[1] !== 'to' && after.t.start < before.t.start);
      if (swapped) problems.push(`${before.t.text} is the share before the flip and ${after.t.text} the share after it; the line states them the other way round`);
    }
  }

  // A line has to say something checkable about its event.
  if (allowed.length > 0 && stated === 0) problems.push("the line states none of this event's numbers or its time; include at least one");

  for (const s of strayDigits(line)) problems.push(`unreadable number form "${s}"`);
  if (HIDDEN.test(original)) problems.push('the line holds a character that cannot be seen');
  const numeral = FOREIGN_NUMERAL.exec(line);
  if (numeral) problems.push(`unreadable number form "${numeral[0]}"; write numbers with the digits 0 to 9`);
  const letter = FOREIGN_LETTER.exec(line);
  if (letter) problems.push(`"${letter[0]}" is not a Latin letter; write the line in plain English letters`);
  const word = QUANTITY_WORDS.exec(line);
  if (word) problems.push(`quantity written in words ("${word[0]}"); a quantity must be one of the event's numbers, in digits`);
  const none = NONE_IS_A_FACT.includes(facts.type) ? null : NONE_OF.exec(line);
  if (none) problems.push(`"${none[0]}" states a count of none, which is not one of this event's facts`);
  const banned = BANNED_NOW.exec(line);
  if (banned) problems.push(`claim about identity, intent or advice ("${banned[0]}")`);
  const kickoff = KICKOFF_WORDS.exec(line);
  if (kickoff && facts.type !== 'kickoff') problems.push(`"${kickoff[0]}" belongs to the kick-off event only; this event happened later`);
  const fullTime = FULL_TIME_WORDS.exec(line);
  if (fullTime && facts.type !== 'full_time') problems.push(`"${fullTime[0]}" belongs to the full time event only`);
  const relative = RELATIVE_WORDS.exec(line);
  if (relative) problems.push(`"${relative[0]}" compares this event with another one, which its facts do not cover`);
  const words = original.trim().split(/\s+/).filter(Boolean).length;
  if (words > MAX_WORDS || original.trim().length > MAX_CHARACTERS) {
    problems.push(`line is too long (${words} words, ${original.trim().length} characters); at most ${MAX_WORDS} words and ${MAX_CHARACTERS} characters`);
  }
  if (original.trim().length === 0) problems.push('empty line');

  return { ok: problems.length === 0, problems };
}

/** The check as first shipped. Kept as it was; see CheckOptions. */
function checkLineV1(line: string, facts: EventFacts): LineCheck {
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
      if (sameKind.some((a) => roundsTo(a, t, direction))) {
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
