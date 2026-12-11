import { serveFile } from '../../../../../server/files';
import { recordFile } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

/** The trade record a clip was made from. Used by `npm run verify`. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const file = await recordFile(id);
  if (!file) return Response.json({ error: 'No such clip.' }, { status: 404 });
  return serveFile(request, file, 'application/json');
}
