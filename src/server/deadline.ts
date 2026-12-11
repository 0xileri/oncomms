/**
 * Give a piece of work a time limit. When the limit passes, the returned
 * promise rejects so the caller can move on; the work itself is not stopped,
 * and whatever it does later is ignored.
 */
export function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took too long (over ${Math.round(ms / 1000)} s)`)), ms);
  });
  // A late failure of abandoned work must not count as an unhandled rejection.
  work.catch(() => {});
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
