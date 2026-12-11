import { describe, expect, it } from 'vitest';
import { within } from '../src/server/deadline';

describe('a time limit on a step', () => {
  it('passes the result through when the work is in time', async () => {
    await expect(within(Promise.resolve(7), 1000, 'Work')).resolves.toBe(7);
    await expect(within(Promise.reject(new Error('no')), 1000, 'Work')).rejects.toThrow('no');
  });

  it('gives up on work that does not finish', async () => {
    const never = new Promise<number>(() => {});
    await expect(within(never, 20, 'The pool lookup')).rejects.toThrow('The pool lookup took too long');
  });
});
