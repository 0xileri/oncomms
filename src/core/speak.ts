/**
 * Numbers in a line: found by code, and turned into spoken words by code.
 * The script model only ever writes digits.
 */

export type TokenKind = 'time' | 'money' | 'percent' | 'number';

export interface NumberToken {
  kind: TokenKind;
  /** The text as written in the line. */
  text: string;
  /** Numeric value. For a time: seconds since midnight UTC. */
  value: number;
  /** For a time: whether seconds were written. */
  hasSeconds?: boolean;
  start: number;
  end: number;
}

const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
// A number has to stand alone: no letter or digit glued to either end, and no
// further ".5" or ",000" after it. "$13.94k", "x12%" and "1,2345" are not
// read as numbers at all, so they are reported as stray digits.
const ALONE_BEFORE = String.raw`(?<![\w.,])`;
const ALONE_AFTER = String.raw`(?!\w|[.,]\d)`;
const TOKEN = new RegExp(
  [
    String.raw`(?<time>\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b)`,
    String.raw`(?<money>\$\s?${NUM}${ALONE_AFTER})`,
    String.raw`(?<percent>${ALONE_BEFORE}${NUM}\s?%)`,
    String.raw`(?<number>${ALONE_BEFORE}${NUM}${ALONE_AFTER})`,
  ].join('|'),
  'g',
);

function toNumber(text: string): number {
  return Number(text.replace(/[$,%\s]/g, ''));
}

/** Every number written in digits in a line. */
export function findNumbers(line: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of line.matchAll(TOKEN)) {
    const g = m.groups!;
    const start = m.index!;
    const text = m[0];
    const base = { text, start, end: start + text.length };
    if (g.time) {
      const [h, min, s] = text.split(':').map(Number);
      out.push({ kind: 'time', value: h! * 3600 + min! * 60 + (s ?? 0), hasSeconds: s !== undefined, ...base });
    } else if (g.money) out.push({ kind: 'money', value: toNumber(text), ...base });
    else if (g.percent) out.push({ kind: 'percent', value: toNumber(text), ...base });
    else out.push({ kind: 'number', value: toNumber(text), ...base });
  }
  return out;
}

/** Digits left in a line after the known number forms are taken out. */
export function strayDigits(line: string): string[] {
  let rest = line;
  for (const t of findNumbers(line).reverse()) rest = rest.slice(0, t.start) + ' '.repeat(t.text.length) + rest.slice(t.end);
  return rest.match(/\S*\d\S*/g) ?? [];
}

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

function below100(n: number): string {
  if (n < 20) return ONES[n]!;
  const t = TENS[Math.floor(n / 10)]!;
  return n % 10 ? `${t}-${ONES[n % 10]}` : t;
}

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h === 0) return below100(r);
  return r ? `${ONES[h]} hundred and ${below100(r)}` : `${ONES[h]} hundred`;
}

/** A whole number in words, British style: 2816 is "two thousand eight hundred and sixteen". */
export function integerToWords(n: number): string {
  if (!Number.isInteger(n) || n < 0) throw new Error(`Not a whole number: ${n}`);
  if (n === 0) return 'zero';
  const groups: number[] = [];
  for (let rest = n; rest > 0; rest = Math.floor(rest / 1000)) groups.push(rest % 1000);
  if (groups.length > SCALES.length) throw new Error(`Too large to speak: ${n}`);
  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]!;
    if (g === 0) continue;
    // "one thousand and five": the last group takes an "and" when it is under 100.
    const and = i === 0 && parts.length > 0 && g < 100 ? 'and ' : '';
    parts.push(and + below1000(g) + (SCALES[i] ? ' ' + SCALES[i] : ''));
  }
  return parts.join(' ');
}

/** A number in words, with decimals read digit by digit: 39.1 is "thirty-nine point one". */
export function numberToWords(text: string): string {
  const clean = text.replace(/,/g, '');
  const [whole, frac] = clean.split('.');
  const head = integerToWords(Number(whole));
  if (!frac) return head;
  return `${head} point ${[...frac].map((d) => ONES[Number(d)]).join(' ')}`;
}

/** A clock time in words: 17:28 is "seventeen twenty-eight", 17:28:14 adds "and fourteen seconds". */
export function timeToWords(text: string): string {
  const [h, m, s] = text.split(':').map(Number);
  const hour = h === 0 ? 'midnight' : below100(h!);
  let out: string;
  if (m === 0) out = h === 0 ? 'midnight' : `${hour} hundred`;
  else if (m! < 10) out = `${h === 0 ? 'zero' : hour} oh ${ONES[m!]}`;
  else out = `${h === 0 ? 'zero' : hour} ${below100(m!)}`;
  if (s !== undefined && s > 0) out += ` and ${below100(s)} ${s === 1 ? 'second' : 'seconds'}`;
  return out;
}

function moneyToWords(text: string): string {
  const clean = text.replace(/[$,\s]/g, '');
  const [whole, frac] = clean.split('.');
  const dollars = Number(whole);
  const cents = frac ? Math.round(Number('0.' + frac) * 100) : 0;
  const d = `${integerToWords(dollars)} ${dollars === 1 ? 'dollar' : 'dollars'}`;
  if (!cents) return d;
  const c = `${integerToWords(cents)} ${cents === 1 ? 'cent' : 'cents'}`;
  return dollars === 0 ? c : `${d} and ${c}`;
}

/** One number token in spoken words. */
export function tokenToWords(t: NumberToken): string {
  switch (t.kind) {
    case 'time':
      return timeToWords(t.text);
    case 'money':
      return moneyToWords(t.text);
    case 'percent':
      return `${numberToWords(t.text.replace(/[%\s]/g, ''))} percent`;
    case 'number':
      return numberToWords(t.text);
  }
}

const NUMERIC_SYMBOL = /^\$?\d[\d.,]*$/;

/**
 * Where a token's symbol is written in a line as a name, not inside another
 * word: exactly as the record spells it, or in capitals (shouted lines are in
 * capitals), with or without a leading "$". A symbol spelled all in lower
 * case is only taken as a name in capitals or after "$", so that a token
 * called "rug" does not make the plain word "rug" a name. The exception is a
 * lower-case symbol that cannot be an ordinary word or a quantity: one that
 * starts with a letter, holds a digit and has two letters or more ("ai16z",
 * "wif2", but not "x2" or "10x").
 */
export function symbolSpans(line: string, symbol: string | undefined): { start: number; end: number }[] {
  const name = symbol?.trim().replace(/^\$+/, '');
  if (!name) return [];
  // A symbol that is itself a number ("67") cannot be told from a count, so it
  // is a name only where the line says so: "the 67 token", "the 67 pool".
  if (/^\d[\d.,]*$/.test(name)) {
    const numeric = new RegExp(`(?<![\\w$.,])${name.replace(/[.]/g, '\\.')}(?= (?:token|coin|pool)\\b)`, 'gi');
    return [...line.matchAll(numeric)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
  }
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lowerCase = name === name.toLowerCase() && /[a-z]/.test(name);
  const ordinaryWord = lowerCase && !(/^[a-z]/.test(name) && /\d/.test(name) && /[a-z].*[a-z]/.test(name));
  const forms = ['\\$?' + escape(name.toUpperCase()), (ordinaryWord ? '\\$' : '\\$?') + escape(name)];
  const re = new RegExp(`(?<![\\w$])(?:${forms.join('|')})(?!\\w)`, 'g');
  return [...line.matchAll(re)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
}

/**
 * The line as the voice should read it: every number written out in words.
 * The caption keeps the original digits. Digits inside the token's own symbol
 * are part of a name and are left as written, except a symbol that is only a
 * number, which is said as that number.
 */
export function toSpoken(line: string, symbol?: string): string {
  let out = line;
  const names = NUMERIC_SYMBOL.test(symbol?.trim() ?? '') ? [] : symbolSpans(line, symbol);
  for (const t of findNumbers(line).reverse()) {
    if (names.some((n) => t.start < n.end && t.end > n.start)) continue;
    out = out.slice(0, t.start) + tokenToWords(t) + out.slice(t.end);
  }
  // "$2,326 sell" is said "…dollar sell": an amount before the thing it describes is singular.
  return out.replace(/\bdollars(?= (?:sell|buy|sale|trade|order|purchase|bid)\b)/gi, 'dollar');
}
