import { open, stat } from 'node:fs/promises';

/** Serve a file, honouring a Range header so players can seek. */
export async function serveFile(request: Request, file: string, type: string, downloadName?: string): Promise<Response> {
  const { size } = await stat(file);
  const headers: Record<string, string> = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=3600',
  };
  if (downloadName) headers['Content-Disposition'] = `attachment; filename="${downloadName}"`;

  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  const length = end - start + 1;
  headers['Content-Length'] = String(length);

  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, start);
    return new Response(buffer, { status, headers });
  } finally {
    await handle.close();
  }
}
