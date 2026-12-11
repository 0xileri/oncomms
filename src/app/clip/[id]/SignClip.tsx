'use client';

import { useEffect, useState } from 'react';

interface Author {
  cluster: 'devnet' | 'mainnet-beta';
  signature: string;
  wallet: string;
}

/** The part of a browser wallet (Phantom, Solflare, Backpack) this page uses. */
interface WalletProvider {
  connect(): Promise<{ publicKey: { toString(): string } }>;
  signAndSendTransaction(tx: unknown): Promise<{ signature: string }>;
}

function findWallet(): WalletProvider | null {
  const w = window as unknown as { phantom?: { solana?: WalletProvider }; solflare?: WalletProvider; backpack?: WalletProvider; solana?: WalletProvider };
  return w.phantom?.solana ?? w.solflare ?? w.backpack ?? w.solana ?? null;
}

function txUrl(a: Author): string {
  return `https://solscan.io/tx/${a.signature}${a.cluster === 'devnet' ? '?cluster=devnet' : ''}`;
}

/**
 * "Called by": lets the person who made a clip sign its hashes with their own
 * wallet, so a posted clip is tied to its author onchain.
 */
export function SignClip({ id, canSign }: { id: string; canSign: boolean }) {
  const [author, setAuthor] = useState<Author | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    fetch(`/api/clips/${id}/sign`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((b: { author?: Author | null }) => {
        if (!live) return;
        setAuthor(b.author ?? null);
        setLoaded(true);
      })
      .catch(() => live && setLoaded(true));
    return () => {
      live = false;
    };
  }, [id]);

  const sign = async () => {
    setError('');
    const wallet = findWallet();
    if (!wallet) {
      setError('No Solana wallet found in this browser. Install Phantom, Solflare or Backpack, then try again.');
      return;
    }
    try {
      setBusy('Connecting your wallet…');
      const { publicKey } = await wallet.connect();
      setBusy('Preparing the transaction…');
      const prepared = (await (await fetch(`/api/clips/${id}/sign?wallet=${publicKey.toString()}`, { cache: 'no-store' })).json()) as {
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
      const { signature } = await wallet.signAndSendTransaction(Transaction.from(bytes));
      setBusy('Waiting for Solana to confirm…');
      const saved = (await (
        await fetch(`/api/clips/${id}/sign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signature }) })
      ).json()) as { author?: Author; error?: string };
      if (!saved.author) throw new Error(saved.error ?? 'The signature could not be confirmed.');
      setAuthor(saved.author);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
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
  if (!canSign) return null;
  return (
    <>
      <dt>Called by</dt>
      <dd className="sign">
        <span className="sign-note">
          Made this clip? Sign its hashes with your wallet and it shows here as called by you. It is one memo transaction; your wallet shows the network fee before you approve. Works with Phantom, Solflare or Backpack in this browser.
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
