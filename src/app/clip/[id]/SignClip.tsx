'use client';

import { useEffect, useState } from 'react';
import { connectedKey, forgetSent, keepSent, readClaim, readSent, sentIsLost, sentSignature, signAnswer, type Key, type SignAnswer } from '../../claim';

interface Author {
  cluster: 'devnet' | 'mainnet-beta';
  signature: string;
  wallet: string;
}

/**
 * The part of a browser wallet (Phantom, Solflare, Backpack) this page uses.
 * Wallets differ in what these calls give back: Phantom's connect() gives the
 * key and Solflare's leaves it on the wallet itself, and a sent transaction
 * comes back as { signature } or as the signature alone.
 */
interface WalletProvider {
  publicKey?: Key | null;
  connect(): Promise<unknown>;
  signAndSendTransaction(tx: unknown): Promise<unknown>;
}

/** How many times, and how far apart, the server is asked whether Solana shows the signed transaction yet. */
const CONFIRM_TRIES = 12;
const CONFIRM_GAP_MS = 3000;

const PRESS_AGAIN = 'Press the button again in a minute: it looks for the transaction you already sent before asking for a new one.';

/** A sent transaction that could not be confirmed, and what the last answer about it was. */
class Unconfirmed extends Error {
  constructor(
    message: string,
    readonly last: Exclude<SignAnswer, 'signed'>,
  ) {
    super(message);
  }
}

function findWallet(): WalletProvider | null {
  const w = window as unknown as { phantom?: { solana?: WalletProvider }; solflare?: WalletProvider; backpack?: WalletProvider; solana?: WalletProvider };
  return w.phantom?.solana ?? w.solflare ?? w.backpack ?? w.solana ?? null;
}

function txUrl(a: Author): string {
  return `https://solscan.io/tx/${a.signature}${a.cluster === 'devnet' ? '?cluster=devnet' : ''}`;
}

/**
 * "Called by": lets the browser that made a clip sign its hashes with a
 * wallet, so a posted clip is tied to its maker onchain. The server asks for
 * the secret this browser was handed when it started the clip, so nobody else
 * is offered the button or can use the calls behind it.
 */
export function SignClip({ id, canSign }: { id: string; canSign: boolean }) {
  const [author, setAuthor] = useState<Author | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Whether this browser holds the clip's secret and the clip can still be signed.
  const [mine, setMine] = useState(false);
  // The clip can still be signed by its maker, whoever is looking at it.
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  // Asked again when the match report arrives: a clip cannot be signed before it has one.
  useEffect(() => {
    let live = true;
    fetch(`/api/clips/${id}/sign`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((b: { author?: Author | null; signable?: boolean }) => {
        if (!live) return;
        setAuthor(b.author ?? null);
        setOpen(b.signable === true);
        setMine(b.signable === true && readClaim(id) !== null);
        setLoaded(true);
      })
      .catch(() => live && setLoaded(true));
    return () => {
      live = false;
    };
  }, [id, canSign]);

  /** Ask the server, a few times, whether Solana shows the signed transaction. The server looks once per request. */
  const confirm = async (signature: string, claim: string): Promise<void> => {
    setBusy('Waiting for Solana to confirm…');
    let last: 'pending' | 'busy' = 'pending';
    for (let attempt = 0; attempt < CONFIRM_TRIES; attempt++) {
      let status = 0;
      let saved = null as { author?: Author; pending?: boolean; error?: string } | null;
      try {
        const res = await fetch(`/api/clips/${id}/sign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signature, claim }) });
        status = res.status;
        // An answer that is not JSON comes from something in front of the site, for example while it restarts.
        saved = (await res.json().catch(() => null)) as typeof saved;
      } catch {
        // No answer at all.
      }
      const answer = signAnswer(status, saved);
      if (answer === 'signed' && saved?.author) {
        forgetSent(id);
        setAuthor(saved.author);
        return;
      }
      // Only this is final: the server read the transaction and it does not sign the clip.
      if (answer === 'refused') {
        forgetSent(id);
        throw new Unconfirmed(saved?.error ?? 'The signature could not be confirmed.', 'refused');
      }
      // Not there yet, or the server is busy or Solana slow: wait and ask again.
      last = answer === 'pending' ? 'pending' : 'busy';
      if (attempt < CONFIRM_TRIES - 1) await new Promise((r) => setTimeout(r, CONFIRM_GAP_MS));
    }
    throw new Unconfirmed(
      last === 'pending' ? `Solana has not shown the transaction yet. ${PRESS_AGAIN}` : `The site could not check the transaction just now. ${PRESS_AGAIN}`,
      last,
    );
  };

  const sign = async () => {
    setError('');
    const wallet = findWallet();
    if (!wallet) {
      setError('No Solana wallet found in this browser. Install Phantom, Solflare or Backpack, then try again.');
      return;
    }
    const claim = readClaim(id);
    if (!claim) {
      setError('Only the browser that made this clip can sign it.');
      return;
    }
    try {
      // A transaction this browser already sent for the clip is looked for first.
      const sent = readSent(id);
      if (sent) {
        try {
          await confirm(sent.signature, claim);
          return;
        } catch (err) {
          // Kept unless it is certainly not going to sign the clip: asking the wallet again costs a second fee.
          if (!(err instanceof Unconfirmed) || !sentIsLost(err.last, sent.at, Date.now())) throw err;
          forgetSent(id);
        }
      }
      setBusy('Connecting your wallet…');
      const address = connectedKey(await wallet.connect(), wallet);
      if (!address) throw new Error('The wallet did not share an address. Unlock it and try again.');
      setBusy('Preparing the transaction…');
      const prepared = ((await (await fetch(`/api/clips/${id}/sign?wallet=${encodeURIComponent(address)}`, { cache: 'no-store', headers: { 'x-clip-claim': claim } }))
        .json()
        .catch(() => null)) ?? { error: 'The site did not answer properly. Try again in a moment.' }) as {
        transaction?: string;
        error?: string;
        author?: Author;
      };
      if (prepared.author) {
        setAuthor(prepared.author);
        return;
      }
      if (!prepared.transaction) throw new Error(prepared.error ?? 'Could not prepare the transaction.');
      const { Transaction } = await import('@solana/web3.js');
      const bytes = Uint8Array.from(atob(prepared.transaction), (c) => c.charCodeAt(0));
      setBusy('Approve it in your wallet…');
      const signature = sentSignature(await wallet.signAndSendTransaction(Transaction.from(bytes)));
      if (!signature) throw new Error('The wallet did not return a transaction signature.');
      // Kept until the server has it, so a reload at this point does not ask for a second transaction.
      keepSent(id, signature);
      await confirm(signature, claim);
    } catch (err) {
      // A request that never reached the site fails with the browser's own words.
      const text = err instanceof TypeError ? 'The site did not answer. Try again in a moment.' : err instanceof Error ? err.message : String(err);
      setError(/reject|denied|cancel/i.test(text) ? 'You cancelled in your wallet. Nothing was signed.' : text);
    } finally {
      setBusy('');
    }
  };

  if (!loaded) return null;
  if (author) {
    return (
      <>
        <dt>Called by</dt>
        <dd>
          <a className="link" href={txUrl(author)} target="_blank" rel="noreferrer">
            {author.wallet}
          </a>
        </dd>
      </>
    );
  }
  if (!canSign || !open) return null;
  if (!mine) {
    // The maker in another browser, or one that did not keep the secret, is told why there is no button.
    return (
      <>
        <dt>Called by</dt>
        <dd className="sign">
          <span className="sign-note">Not signed. Its maker can sign it with a wallet, from the browser that made the clip and no other.</span>
        </dd>
      </>
    );
  }
  return (
    <>
      <dt>Called by</dt>
      <dd className="sign">
        <span className="sign-note">
          You made this clip in this browser, so you can sign its hashes with your wallet and it shows here as called by you. It is one memo transaction; your wallet shows the network fee before you approve. It looks for Phantom, Solflare or Backpack in this browser.
        </span>
        <button type="button" className="btn" onClick={sign} disabled={busy !== ''}>
          {busy || 'Sign this clip'}
        </button>
        {error ? (
          <span className="error" role="alert">
            {error}
          </span>
        ) : null}
      </dd>
    </>
  );
}
