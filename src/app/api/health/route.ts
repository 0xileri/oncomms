import { configProblems, walletState } from '../../../server/config';
import { lastRender, queueLengths, startBackgroundWork } from '../../../server/pipeline';
import { canRender } from '../../../server/render';
import { checkStorage } from '../../../server/store';

export const dynamic = 'force-dynamic';

/**
 * Whether the server is up, for the host's health check: how much work is
 * waiting, whether it has the video bundle, and what it is missing to make new
 * clips. For the person deploying it also says whether the data folder can be
 * written to and how many made clips it holds, whether the wallet for match
 * reports can be read, and how the last video render ended. Answers 200
 * whenever the server is running, so none of these fails the host's check.
 */
export async function GET(): Promise<Response> {
  startBackgroundWork();
  const [bundle, storage] = await Promise.all([canRender(), checkStorage()]);
  return Response.json(
    { ok: true, queue: queueLengths(), canRender: bundle, lastRender: lastRender(), storage, wallet: walletState(), problems: configProblems() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
