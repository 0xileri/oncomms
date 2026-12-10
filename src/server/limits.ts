/**
 * Limits on new clips. Each one costs a model call and several speech calls,
 * so the public form is capped per visitor and per day.
 */
const PER_VISITOR = Number(process.env.CLIPS_PER_VISITOR_PER_DAY ?? 3);
const PER_DAY = Number(process.env.CLIPS_PER_DAY ?? 40);

interface Counters {
  day: string;
  total: number;
  byVisitor: Map<string, number>;
}

const g = globalThis as unknown as { __oncommsLimits?: Counters };
const counters: Counters = (g.__oncommsLimits ??= { day: '', total: 0, byVisitor: new Map() });

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Returns a reason if this visitor may not start a new clip now. */
export function refuse(visitor: string): string | null {
  if (counters.day !== today()) {
    counters.day = today();
    counters.total = 0;
    counters.byVisitor.clear();
  }
  if (counters.total >= PER_DAY) return 'The site has made as many new clips as it can today. Watch one of the finished ones, or come back tomorrow (UTC).';
  if ((counters.byVisitor.get(visitor) ?? 0) >= PER_VISITOR) return `You can call ${PER_VISITOR} new matches a day. Come back tomorrow (UTC).`;
  return null;
}

export function count(visitor: string): void {
  counters.total++;
  counters.byVisitor.set(visitor, (counters.byVisitor.get(visitor) ?? 0) + 1);
}
