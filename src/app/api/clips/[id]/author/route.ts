import { getAuthor } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

/** Who signed this clip as its author, or null. Used by `npm run verify`. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return Response.json({ author: await getAuthor(id) }, { headers: { 'Cache-Control': 'no-store' } });
}
