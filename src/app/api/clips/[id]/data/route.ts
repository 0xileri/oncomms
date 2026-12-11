import { serveFile } from '../../../../../server/files';
import { clipFile } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

/** The clip's data: lines, hashes and where its match report is. Used by `npm run verify`. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const file = await clipFile(id, 'clip.json');
  if (!file) return Response.json({ error: 'No such clip.' }, { status: 404 });
  return serveFile(request, file, 'application/json');
}
