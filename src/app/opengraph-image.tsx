import { OG_SIZE, ogCard } from './og';

export const alt = 'On Comms: every token has a match. Hear it called.';
export const size = OG_SIZE;
export const contentType = 'image/png';
// Drawn when asked for, so a build without network access cannot bake in the fallback font.
export const dynamic = 'force-dynamic';

/** The link preview picture for the home page and for any page without its own. */
export default function Image() {
  return ogCard({
    kicker: 'Solana tokens, called like football',
    headline: 'Every token has a match.',
    marked: 'Hear it called.',
    line: 'Voiced commentary clips where every line links to the transaction behind it.',
  });
}
