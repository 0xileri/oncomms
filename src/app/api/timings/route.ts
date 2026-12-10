import { listRuns } from '../../../server/store';

export const dynamic = 'force-dynamic';

/**
 * How long recent clips took to make on this server, as recorded while they
 * were made. Used by `npm run timing`.
 */
export async function GET(request: Request): Promise<Response> {
  const limit = Math.min(50, Math.max(1, Number(new URL(request.url).searchParams.get('limit') ?? 10)));
  return Response.json({ runs: await listRuns(limit) }, { headers: { 'Cache-Control': 'no-store' } });
}
