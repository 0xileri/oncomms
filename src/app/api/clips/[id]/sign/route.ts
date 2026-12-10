import { PublicKey } from '@solana/web3.js';
import { prepareAuthorTx, readReport } from '../../../../../core/report';
import { getAuthor, getClip, saveFile, type AuthorRef } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

function validWallet(address: string): boolean {
  try {
    return PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return false;
  }
}

/**
 * Step 1 of signing a clip: ?wallet=<address> returns the unsigned memo
 * transaction for that wallet to sign and send. Without a wallet it returns
 * who has signed, if anyone.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  const clip = await getClip(id);
  if (!clip) return Response.json({ error: 'No such clip.' }, { status: 404 });
  const author = await getAuthor(id);
  const wallet = new URL(request.url).searchParams.get('wallet');
  if (!wallet) return Response.json({ author }, { headers: { 'Cache-Control': 'no-store' } });

  if (author) return Response.json({ error: 'This clip is already signed.', author }, { status: 409 });
  if (!clip.report) return Response.json({ error: 'This clip has no match report yet, so there is nothing to sign.' }, { status: 409 });
  if (!validWallet(wallet)) return Response.json({ error: 'That is not a wallet address.' }, { status: 400 });
  try {
    const { memo } = await readReport(clip.report);
    const transaction = await prepareAuthorTx(memo, wallet, clip.report.cluster);
    return Response.json({ transaction, cluster: clip.report.cluster }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error(`[clip ${id}] could not prepare the author transaction:`, err);
    return Response.json({ error: 'Solana did not answer. Try again in a moment.' }, { status: 502 });
  }
}

/**
 * Step 2: { signature } of the transaction the author sent. The server reads
 * it back from Solana and records the author only if the memo carries this
 * clip's hashes. Nothing the browser says about the signer is trusted.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  const clip = await getClip(id);
  if (!clip?.report) return Response.json({ error: 'No such clip, or it has no match report.' }, { status: 404 });
  const existing = await getAuthor(id);
  if (existing) return Response.json({ author: existing });

  let signature = '';
  try {
    signature = String(((await request.json()) as { signature?: unknown }).signature ?? '');
  } catch {
    // Handled below.
  }
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature)) return Response.json({ error: 'Send the transaction signature.' }, { status: 400 });

  // The transaction can take a few seconds to be confirmed.
  let lastError = 'The transaction was not found on Solana.';
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const onchain = await readReport({ cluster: clip.report.cluster, signature });
      const { memo } = onchain;
      if (memo.signed !== 'author' || memo.record !== clip.hashes.record || memo.events !== clip.hashes.events || memo.pool !== clip.pool.address) {
        return Response.json({ error: 'That transaction does not carry this clip’s hashes.' }, { status: 400 });
      }
      const author: AuthorRef = { cluster: clip.report.cluster, signature, wallet: onchain.signers[0]!, slot: onchain.slot };
      await saveFile(id, 'author.json', JSON.stringify(author, null, 1) + '\n');
      return Response.json({ author });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (!/was not found/.test(lastError)) break;
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  return Response.json({ error: lastError }, { status: 400 });
}
