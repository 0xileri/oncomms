import { getClip } from '../../../server/store';
import { OG_SIZE, ogCard } from '../../og';
import { loudestLine, shownName } from '../../site';

export const alt = 'A football-style commentary clip of a Solana token, from On Comms';
export const size = OG_SIZE;
export const contentType = 'image/png';
export const dynamic = 'force-dynamic';

/** The link preview picture for one clip: its token and its loudest line. */
export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const clip = await getClip((await params).id);
  if (!clip) {
    // A clip still being made, or none: the site's own picture.
    return ogCard({ kicker: 'Solana tokens, called like football', headline: 'Every token has a match.', marked: 'Hear it called.' });
  }
  const loudest = loudestLine(clip.lines);
  const day = new Date(clip.window.to * 1000).toISOString().slice(0, 10);
  return ogCard({
    kicker: `Match replay · ${shownName(clip.pool.dex, 20)} · ${day}`,
    headline: `$${shownName(clip.token.symbol)}`,
    marked: 'on comms',
    line: loudest ? `“${shownName(loudest.caption, 150)}”` : undefined,
  });
}
