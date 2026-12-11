/**
 * What a browser keeps so its owner can sign a clip they made: the secret it
 * is handed when it starts the clip, and the signature of a signing
 * transaction it sent that the server has not recorded yet. Also the two
 * places where browser wallets differ. No Node imports and no React.
 */
const key = (id: string): string => `oncomms.claim.${id}`;
const sentKey = (id: string): string => `oncomms.sent.${id}`;

export interface Key {
  toString(): string;
}

/** The connected wallet's address, from whichever place this wallet puts it. */
export function connectedKey(connected: unknown, wallet: { publicKey?: Key | null }): string | null {
  const given = connected && typeof connected === 'object' ? (connected as { publicKey?: Key | null }).publicKey : null;
  const key = given ?? wallet.publicKey;
  return key ? key.toString() : null;
}

/** The signature of a sent transaction, from either answer shape. */
export function sentSignature(sent: unknown): string | null {
  if (typeof sent === 'string') return sent || null;
  const signature = sent && typeof sent === 'object' ? (sent as { signature?: unknown }).signature : null;
  return typeof signature === 'string' && signature ? signature : null;
}

/** Secrets handed to this page, kept until it is reloaded or closed: what is left when the browser blocks storage. */
const held = new Map<string, string>();

/**
 * Keep a new clip's secret. A browser that blocks storage holds it only until
 * the page is reloaded or closed, and cannot sign after that.
 */
export function keepClaim(id: string, claim: unknown): void {
  if (typeof claim !== 'string' || !claim) return;
  held.set(id, claim);
  try {
    window.localStorage.setItem(key(id), claim);
  } catch {
    // Storage is blocked or full.
  }
}

/** The secret this browser holds for a clip, or null when it did not make the clip. */
export function readClaim(id: string): string | null {
  try {
    const stored = window.localStorage.getItem(key(id));
    if (stored) return stored;
  } catch {
    // Storage is blocked.
  }
  return held.get(id) ?? null;
}

/** Remember the signing transaction this browser sent for a clip, and when. */
export function keepSent(id: string, signature: string, now = Date.now()): void {
  try {
    window.localStorage.setItem(sentKey(id), `${signature}@${now}`);
  } catch {
    // Storage is blocked or full.
  }
}

/** The signing transaction this browser sent for a clip and the time it was sent (0 when that is not known). */
export function readSent(id: string): { signature: string; at: number } | null {
  try {
    const [signature, at] = (window.localStorage.getItem(sentKey(id)) ?? '').split('@');
    return signature ? { signature, at: Number(at) || 0 } : null;
  } catch {
    return null;
  }
}

/**
 * What the server's answer about a sent signing transaction means.
 * "pending": Solana does not show the transaction yet. "busy": no usable answer
 * (the server was busy, restarting or unreachable, or Solana was slow), which says
 * nothing about the transaction. "refused": the server read it and it does not sign the clip.
 */
export type SignAnswer = 'signed' | 'pending' | 'busy' | 'refused';

/** `status` is 0 when no answer came, and `body` is null when the answer was not JSON. */
export function signAnswer(status: number, body: { author?: unknown; pending?: unknown; error?: unknown } | null): SignAnswer {
  if (body?.author) return 'signed';
  if (body?.pending === true) return 'pending';
  if (!body || status === 0 || status === 429 || status >= 500) return 'busy';
  return 'refused';
}

/**
 * A transaction is valid for about a minute and a half after the wallet builds it.
 * One that Solana still does not show this long after it was sent never will be.
 */
export const SENT_LOST_AFTER_MS = 5 * 60_000;

/**
 * Whether to stop looking for a transaction this browser sent and ask the wallet for a new one.
 * Only when the server refused it, or when Solana still does not show it long after it was sent.
 * A check that got no usable answer keeps it: it may well have landed.
 */
export function sentIsLost(last: Exclude<SignAnswer, 'signed'>, sentAt: number, now: number): boolean {
  return last === 'refused' || (last === 'pending' && now - sentAt > SENT_LOST_AFTER_MS);
}

export function forgetSent(id: string): void {
  try {
    window.localStorage.removeItem(sentKey(id));
  } catch {
    // Nothing was kept.
  }
}
