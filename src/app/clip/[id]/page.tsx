import Link from 'next/link';
import { notFound } from 'next/navigation';
import { currentStatus } from '../../../server/pipeline';
import { getClip } from '../../../server/store';
import { ClipView } from './ClipView';
import { Progress } from './Progress';

export const dynamic = 'force-dynamic';

export default async function ClipPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { id } = await params;
  const startAt = Number((await searchParams).t ?? 0) || 0;
  const clip = await getClip(id);
  const status = clip ? null : await currentStatus(id);
  if (!clip && !status) notFound();
  return (
    <main className="wrap">
      <header className="top">
        <Link className="brand" href="/">
          ON COMMS
        </Link>
        <span className="tagline">Every token has a match. On Comms calls it.</span>
      </header>
      {clip ? (
        <ClipView clip={clip} startAt={startAt} />
      ) : (
        <Progress id={id} initial={{ stage: status!.stage, message: status!.message, createdAt: status!.createdAt }} />
      )}
      <footer className="foot">
        <span>Every line is a real onchain event. Click one to open its transaction.</span>
        <span>Data by CoinGecko API</span>
      </footer>
    </main>
  );
}
