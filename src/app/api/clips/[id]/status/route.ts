import { currentStatus } from '../../../../../server/pipeline';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const status = await currentStatus(id);
  if (!status) return Response.json({ error: 'No such clip.' }, { status: 404 });
  // The raw error can quote an upstream service, the visitor key is for the limits alone, and the claim is the maker's; none is sent out.
  const { error: _error, visitor: _visitor, claim: _claim, ...shown } = status;
  return Response.json(shown, { headers: { 'Cache-Control': 'no-store' } });
}
