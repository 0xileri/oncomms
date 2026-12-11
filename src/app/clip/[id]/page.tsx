import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentStatus } from '../../../server/pipeline';
import { getClip } from '../../../server/store';
import { SiteFooter, SiteHeader } from '../../Chrome';
import { ClipView } from './ClipView';
import { Progress } from './Progress';

export const dynamic = 'force-dynamic';

/** Title and description for link previews: the token and the clip's biggest line. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const clip = await getClip((await params).id);
  if (!clip) return { title: 'On Comms' };
  const caps = (x: string): number => x.replace(/[^A-Z]/g, '').length;
  const loudest = [...clip.lines].sort((a, b) => caps(b.caption) - caps(a.caption))[0];
  const title = `$${clip.token.symbol} on comms`;
  const description = `${loudest ? `"${loudest.caption}" ` : ''}Football-style commentary where every line is a real onchain trade. Data by CoinGecko API.`;
  return { title, description, openGraph: { title, description, siteName: 'On Comms' }, twitter: { card: 'summary', title, description } };
}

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
    <>
      <SiteHeader />
      <main id="main" className="wrap">
        {clip ? (
          <ClipView clip={clip} startAt={startAt} />
        ) : (
          <Progress id={id} initial={{ stage: status!.stage, message: status!.message, createdAt: status!.createdAt }} />
        )}
      </main>
      <SiteFooter />
    </>
  );
}
