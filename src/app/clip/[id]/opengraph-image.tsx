import { getClip } from '../../../server/store';
import { OG_SIZE, ogCard } from '../../og';
import { loudestLine, shownName } from '../../site';

export const alt = 'A football-style commentary clip of a Solana token, from On Comms';
export const size = OG_SIZE;
export const contentType = 'image/png';
export const dynamic = 'force-dynamic';

// A clip's picture never changes once the clip exists, and drawing one takes over a second of CPU:
// each is drawn once and its bytes are kept. The site's own picture, for an unknown id, is kept under ''.
const drawn = new Map<string, ArrayBuffer>();
const KEPT = 200;

async function keep(key: string, maxAge: number, draw: () => Promise<Response>): Promise<Response> {
  let bytes = drawn.get(key);
  if (!bytes) {
    bytes = await (await draw()).arrayBuffer();
    if (drawn.size >= KEPT) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, bytes);
  }
  return new Response(bytes, { headers: { 'Content-Type': contentType, 'Cache-Control': `public, max-age=${maxAge}` } });
}

/** The link preview picture for one clip: its token and its loudest line. */
export default async function Image({ params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const id = (await params).id;
  const clip = await getClip(id);
  if (!clip) {
    // A clip still being made, or none: the site's own picture, for a short time so the clip's own replaces it.
    return keep('', 60, () => ogCard({ kicker: 'Solana tokens, called like football', headline: 'Every token has a match.', marked: 'Hear it called.' }));
  }
  const loudest = loudestLine(clip.lines);
  const day = new Date(clip.window.to * 1000).toISOString().slice(0, 10);
  return keep(id, 86_400, () =>
    ogCard({
      kicker: `Match replay · ${shownName(clip.pool.dex, 20)} · ${day}`,
      headline: `$${shownName(clip.token.symbol)}`,
      marked: 'on comms',
      line: loudest ? `“${shownName(loudest.caption, 150)}”` : undefined,
    }),
  );
}
