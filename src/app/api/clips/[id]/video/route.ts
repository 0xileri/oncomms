import { serveFile } from '../../../../../server/files';
import { clipFile, getClip } from '../../../../../server/store';

export const dynamic = 'force-dynamic';

/** The rendered MP4: ?format=portrait (default) or landscape. Add &download=1 to save it. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const url = new URL(request.url);
  const format = url.searchParams.get('format') ?? 'portrait';
  if (format !== 'portrait' && format !== 'landscape') {
    return Response.json({ error: 'The format is portrait or landscape.' }, { status: 400 });
  }
  const file = await clipFile(id, `${format}.mp4`);
  if (!file) {
    const known = (await getClip(id)) !== null;
    return Response.json({ error: known ? 'This video is not rendered yet.' : 'No such clip.' }, { status: 404 });
  }
  let name: string | undefined;
  if (url.searchParams.get('download')) {
    const clip = await getClip(id);
    const symbol = (clip?.token.symbol ?? 'clip').replace(/[^A-Za-z0-9]/g, '') || 'clip';
    name = `oncomms-${symbol}-${format}.mp4`;
  }
  return serveFile(request, file, 'video/mp4', name);
}
