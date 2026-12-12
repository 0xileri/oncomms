import { readSmallJson } from '../../../server/body';
import { configProblems } from '../../../server/config';
import { callTheMatch, validAddress } from '../../../server/pipeline';

export const dynamic = 'force-dynamic';

const MINUTES = [5, 15, 30, 60];

function visitor(request: Request): string {
  return request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}

/** Whether an Origin header names this site. Another site's page may not start clips for its visitors. */
function ownOrigin(origin: string, request: Request): boolean {
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const own = [request.headers.get('x-forwarded-host')?.split(',')[0]?.trim(), request.headers.get('host'), new URL(request.url).host];
  return own.includes(host);
}

/** Start a new clip: { address, minutes } -> { id, claim }. */
export async function POST(request: Request): Promise<Response> {
  // A browser cannot send JSON to another site without asking first, so this and the origin check keep the form to this site.
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
    return Response.json({ error: 'Send JSON with an address and minutes.' }, { status: 415 });
  }
  // Browsers say where a request comes from; that is trusted first, and the Origin header is compared when they do not.
  const site = request.headers.get('sec-fetch-site');
  const origin = request.headers.get('origin');
  const foreign = site ? site !== 'same-origin' && site !== 'none' : origin !== null && !ownOrigin(origin, request);
  if (foreign) {
    return Response.json({ error: 'New clips can only be started from the On Comms site.' }, { status: 403 });
  }
  const body = (await readSmallJson(request)) as { address?: unknown; minutes?: unknown } | null;
  if (!body || typeof body !== 'object') {
    return Response.json({ error: 'Send JSON with an address and minutes.' }, { status: 400 });
  }
  const address = typeof body.address === 'string' ? body.address.trim() : '';
  const minutes = Number(body.minutes ?? 15);
  if (!validAddress(address)) {
    return Response.json({ error: 'That is not a Solana address. Paste a token mint or a pool address.' }, { status: 400 });
  }
  if (!MINUTES.includes(minutes)) {
    return Response.json({ error: `Pick a window of ${MINUTES.join(', ')} minutes.` }, { status: 400 });
  }
  const problem = configProblems()[0];
  if (problem) return Response.json({ error: problem }, { status: 503 });

  const called = await callTheMatch(address, minutes, visitor(request));
  if ('refused' in called) return Response.json({ error: called.refused }, { status: called.code });
  // A new clip comes with the secret that lets this browser sign it later. It is sent this once and never again.
  return Response.json({ id: called.id, ...(called.claim ? { claim: called.claim } : {}) }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
}
