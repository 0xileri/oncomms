import { serveFile } from '../../../../../server/files';
import { clipFile } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const file = await clipFile(id, 'audio.wav');
  if (!file) return new Response('Not found', { status: 404 });
  return serveFile(request, file, 'audio/wav');
}
