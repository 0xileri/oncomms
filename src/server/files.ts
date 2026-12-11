import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';

/** Whether an If-None-Match header names this tag. */
function named(header: string, etag: string): boolean {
  return header.split(',').some((t) => {
    const tag = t.trim();
    return tag === '*' || tag === etag || tag === `W/${etag}`;
  });
}

/**
 * Serve a file as a stream, honouring a Range header so players can seek.
 * The browser may keep a copy but must ask each time whether it is still
 * current, and is answered from the file's size and time, so a video that was
 * rendered again is never shown from an old copy.
 */
export async function serveFile(request: Request, file: string, type: string, downloadName?: string): Promise<Response> {
  // Everything is read from one open file, so a file replaced meanwhile cannot mix two versions.
  const handle = await open(file, 'r');
  let streaming = false;
  try {
    const { size, mtimeMs } = await handle.stat();
    const modified = Math.floor(mtimeMs / 1000) * 1000;
    const etag = `"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"`;
    const headers: Record<string, string> = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      ETag: etag,
      'Last-Modified': new Date(modified).toUTCString(),
    };
    if (downloadName) headers['Content-Disposition'] = `attachment; filename="${downloadName}"`;

    const noneMatch = request.headers.get('if-none-match');
    const since = Date.parse(request.headers.get('if-modified-since') ?? '');
    if (noneMatch ? named(noneMatch, etag) : !Number.isNaN(since) && modified <= since) {
      return new Response(null, { status: 304, headers });
    }

    let start = 0;
    let end = size - 1;
    let status = 200;
    // A range asked for against an older copy gets the whole current file instead.
    const ifRange = request.headers.get('if-range');
    const sameCopy = !ifRange || ifRange === etag || Date.parse(ifRange) === modified;
    const range = sameCopy ? /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '') : null;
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
    const length = Math.max(0, end - start + 1);
    headers['Content-Length'] = String(length);
    if (length === 0 || request.method === 'HEAD') return new Response(null, { status, headers });

    // The stream closes the file when it ends or the client goes away.
    const stream = handle.createReadStream({ start, end });
    streaming = true;
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, { status, headers });
  } finally {
    if (!streaming) await handle.close();
  }
}
