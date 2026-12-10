import { count, refuse } from '../../../server/limits';
import { callTheMatch, validAddress } from '../../../server/pipeline';

export const dynamic = 'force-dynamic';

const MINUTES = [5, 15, 30, 60];

function visitor(request: Request): string {
  return request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}

/** Start a new clip: { address, minutes } -> { id }. */
export async function POST(request: Request): Promise<Response> {
  let body: { address?: unknown; minutes?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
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
  if (!process.env.ONCOMMS_TTS_API_KEY) {
    return Response.json({ error: 'This server has no speech key, so it cannot make new clips.' }, { status: 503 });
  }
  const who = visitor(request);
  const reason = refuse(who);
  if (reason) return Response.json({ error: reason }, { status: 429 });

  const { id, reused } = await callTheMatch(address, minutes);
  if (!reused) count(who);
  return Response.json({ id }, { status: 202 });
}
