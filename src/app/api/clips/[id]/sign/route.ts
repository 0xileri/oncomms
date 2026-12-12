import { PublicKey } from '@solana/web3.js';
import type { ClipData } from '../../../../../core/clip-types';
import { memoProblem, prepareAuthorTx, readReport } from '../../../../../core/report';
import { readSmallJson } from '../../../../../server/body';
import { allow, claimMatches } from '../../../../../server/claims';
import { within } from '../../../../../server/deadline';
import { getAuthor, getClip, getStatus, isSample, saveFileOnce, type AuthorRef } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

const NO_STORE = { 'Cache-Control': 'no-store' };
/** How long one read from Solana may take before the request gives up. */
const RPC_LIMIT_MS = 15_000;
/** Calls that read from Solana, per minute: for one clip, and for the whole site. */
const PER_CLIP = 20;
const PER_SITE = 60;

const NOT_YOURS = 'Only the browser that made this clip can sign it.';
const BUSY = 'Too many signing requests right now. Try again in a minute.';

function validWallet(address: string): boolean {
  try {
    return PublicKey.isOnCurve(new PublicKey(address).toBytes());
  } catch {
    return false;
  }
}

/**
 * The hash of the maker's secret, for a clip that can still be signed: made
 * on this site with a secret, not a shipped sample. Clips from before secrets
 * existed have none, so nobody can newly sign them.
 */
async function claimOf(id: string): Promise<string | undefined> {
  if (await isSample(id)) return undefined;
  return (await getStatus(id))?.claim;
}

/** Every call that reads from Solana is counted, so these routes cannot be used to use up the RPC allowance. */
function withinLimits(id: string): boolean {
  return allow(`sign:${id}`, PER_CLIP, 60_000) && allow('sign', PER_SITE, 60_000);
}

// Clips whose signature is being read from Solana right now: one read at a time for each.
const g = globalThis as unknown as { __oncommsSigning?: Set<string> };
const signing = (g.__oncommsSigning ??= new Set<string>());

/**
 * Step 1 of signing a clip: ?wallet=<address>, with the maker's secret in the
 * x-clip-claim header, returns the unsigned memo transaction for that wallet
 * to sign and send. Without a wallet it returns who has signed, if anyone,
 * and whether the clip can be signed at all.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  const clip = await getClip(id);
  if (!clip) return Response.json({ error: 'No such clip.' }, { status: 404 });
  const author = await getAuthor(id);
  const claim = author ? undefined : await claimOf(id);
  const wallet = new URL(request.url).searchParams.get('wallet');
  if (!wallet) return Response.json({ author, signable: !author && clip.report !== undefined && claim !== undefined }, { headers: NO_STORE });

  if (author) return Response.json({ error: 'This clip is already signed.', author }, { status: 409 });
  if (!clip.report) return Response.json({ error: 'This clip has no match report yet, so there is nothing to sign.' }, { status: 409 });
  // The secret is checked before anything is read from Solana.
  if (!claimMatches(request.headers.get('x-clip-claim'), claim)) return Response.json({ error: NOT_YOURS }, { status: 403 });
  if (!validWallet(wallet)) return Response.json({ error: 'That is not a wallet address.' }, { status: 400 });
  if (!withinLimits(id)) return Response.json({ error: BUSY }, { status: 429, headers: { 'Retry-After': '60' } });
  try {
    const { memo } = await within(readReport(clip.report), RPC_LIMIT_MS, 'Reading the match report');
    if (memoProblem(memo, clip, 'report')) return Response.json({ error: 'This clip’s match report does not carry its hashes, so there is nothing to sign.' }, { status: 409 });
    const transaction = await within(prepareAuthorTx(memo, wallet, clip.report.cluster), RPC_LIMIT_MS, 'Preparing the transaction');
    return Response.json({ transaction, cluster: clip.report.cluster }, { headers: NO_STORE });
  } catch (err) {
    console.error(`[clip ${id}] could not prepare the author transaction:`, err);
    return Response.json({ error: 'Solana did not answer. Try again in a moment.' }, { status: 502 });
  }
}

/**
 * Read a sent transaction back from Solana and decide whether it signs this
 * clip. The wallet shown as "called by" is the one that paid for the
 * transaction, and the memo instruction itself must name it as a signer.
 */
async function authorFrom(clip: ClipData & { report: NonNullable<ClipData['report']> }, signature: string): Promise<{ author: AuthorRef } | { pending: true } | { refused: string }> {
  let onchain;
  try {
    onchain = await within(readReport({ cluster: clip.report.cluster, signature }), RPC_LIMIT_MS, 'Reading the transaction');
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (/was not found/.test(text)) return { pending: true };
    if (/failed onchain/.test(text)) return { refused: 'That transaction failed on Solana, so nothing was signed.' };
    if (/carries no On Comms match report/.test(text)) return { refused: 'That transaction does not carry this clip’s hashes.' };
    throw err;
  }
  const wallet = onchain.signers[0];
  if (memoProblem(onchain.memo, clip, 'author') || !wallet || !onchain.memoSigners.includes(wallet)) {
    return { refused: 'That transaction does not carry this clip’s hashes.' };
  }
  return { author: { cluster: clip.report.cluster, signature, wallet, slot: onchain.slot } };
}

/**
 * Step 2: { signature, claim } with the signature of the transaction the
 * author sent and the maker's secret. The server reads the transaction back
 * from Solana once and records the author only if its memo carries this
 * clip's hashes. A transaction Solana does not show yet answers 202
 * { pending: true }, and the browser asks again. Nothing the browser says
 * about the signer is trusted.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  const clip = await getClip(id);
  const report = clip?.report;
  if (!clip || !report) return Response.json({ error: 'No such clip, or it has no match report.' }, { status: 404 });
  const existing = await getAuthor(id);
  if (existing) return Response.json({ author: existing }, { headers: NO_STORE });

  let body: { signature?: unknown; claim?: unknown } = {};
  const sent = await readSmallJson(request);
  if (sent && typeof sent === 'object') body = sent;
  if (!claimMatches(body.claim, await claimOf(id))) return Response.json({ error: NOT_YOURS }, { status: 403 });
  const signature = typeof body.signature === 'string' ? body.signature : '';
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature)) return Response.json({ error: 'Send the transaction signature.' }, { status: 400 });
  if (signing.has(id) || !withinLimits(id)) return Response.json({ error: BUSY }, { status: 429, headers: { 'Retry-After': '5' } });

  signing.add(id);
  try {
    const result = await authorFrom({ ...clip, report }, signature);
    if ('pending' in result) return Response.json({ pending: true }, { status: 202, headers: NO_STORE });
    if ('refused' in result) return Response.json({ error: result.refused }, { status: 400 });
    // The first valid signature is kept. A second one arriving at the same moment gets the first one back.
    const saved = await saveFileOnce(id, 'author.json', JSON.stringify(result.author, null, 1) + '\n');
    return Response.json({ author: saved ? result.author : ((await getAuthor(id)) ?? result.author) }, { headers: NO_STORE });
  } catch (err) {
    console.error(`[clip ${id}] could not read the author transaction:`, err);
    return Response.json({ error: 'Solana did not answer. Try again in a moment.' }, { status: 502 });
  } finally {
    signing.delete(id);
  }
}
