import { Connection, type Keypair } from '@solana/web3.js';
import { ONCOMMS_CLUSTER, ONCOMMS_WALLET, cluster, readReport, rpcUrl, type ReportMemo, type ReportRef } from '../core/report';

/**
 * Look for a match report that is already on Solana. A send can time out
 * here and still land, so before the report is written again the wallet's
 * recent transactions are searched for a memo with the same content.
 */
export async function findReport(memo: ReportMemo, wallet: Keypair): Promise<ReportRef | null> {
  const c = cluster();
  const connection = new Connection(rpcUrl(c), 'confirmed');
  const text = JSON.stringify(memo);
  const recent = await connection.getSignaturesForAddress(wallet.publicKey, { limit: 50 });
  for (const entry of recent) {
    if (entry.err || !entry.memo?.includes(text)) continue;
    const onchain = await readReport({ cluster: c, signature: entry.signature });
    const m = onchain.memo;
    if (m.signed === undefined && m.record === memo.record && m.events === memo.events && m.lines === memo.lines && m.pool === memo.pool && m.from === memo.from && m.to === memo.to) {
      return { cluster: c, signature: entry.signature, wallet: wallet.publicKey.toBase58(), slot: onchain.slot, ...(onchain.blockTime ? { time: onchain.blockTime } : {}) };
    }
  }
  return null;
}

/** Lamports below which the wallet that pays for match reports is close to empty. */
const LOW_BALANCE = 2_000_000;

/** Say so in the log when the wallet cannot pay for many more reports. */
export async function warnIfWalletLow(wallet: Keypair): Promise<void> {
  // Reports from another wallet or on another cluster do not pass `npm run verify` without its --wallet and --cluster flags.
  if (cluster() !== ONCOMMS_CLUSTER) console.warn(`[report] SOLANA_CLUSTER is not ${ONCOMMS_CLUSTER}: match reports are written to ${cluster()}.`);
  if (wallet.publicKey.toBase58() !== ONCOMMS_WALLET) console.warn(`[report] match reports are signed by ${wallet.publicKey.toBase58()}, not the On Comms wallet ${ONCOMMS_WALLET}.`);
  const connection = new Connection(rpcUrl(cluster()), 'confirmed');
  const lamports = await connection.getBalance(wallet.publicKey);
  if (lamports < LOW_BALANCE) console.warn(`[report] the On Comms wallet holds ${lamports} lamports; match reports stop when it runs out.`);
}
