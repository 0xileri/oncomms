import { getAuthor, getClip } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

/** Who signed this clip as its author, or null. Used by `npm run verify`. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!(await getClip(id))) return Response.json({ error: 'No such clip.' }, { status: 404 });
  return Response.json({ author: await getAuthor(id) }, { headers: { 'Cache-Control': 'no-store' } });
}
