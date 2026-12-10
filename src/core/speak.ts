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
const TOKEN = new RegExp(
  [
    String.raw`(?<time>\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b)`,
    String.raw`(?<money>\$\s?${NUM})`,
    String.raw`(?<percent>${NUM}\s?%)`,
    String.raw`(?<number>(?<![\w.,])${NUM}(?![\w]))`,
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

/**
 * The line as the voice should read it: every number written out in words.
 * The caption keeps the original digits.
 */
export function toSpoken(line: string): string {
  let out = line;
  for (const t of findNumbers(line).reverse()) {
    out = out.slice(0, t.start) + tokenToWords(t) + out.slice(t.end);
  }
  // "$2,326 sell" is said "…dollar sell": an amount before the thing it describes is singular.
  return out.replace(/\bdollars(?= (?:sell|buy|sale|trade|order|purchase|bid)\b)/gi, 'dollar');
}
