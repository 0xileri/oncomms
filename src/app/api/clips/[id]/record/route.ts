import { serveFile } from '../../../../../server/files';
import { clipFile } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

/** The trade record a clip was made from. Used by `npm run verify`. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const file = await clipFile(id, 'record.json');
  if (!file) return new Response('Not found', { status: 404 });
  return serveFile(request, file, 'application/json');
}
