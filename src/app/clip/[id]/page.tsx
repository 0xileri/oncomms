import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentStatus } from '../../../server/pipeline';
import { getClip } from '../../../server/store';
import { SiteFooter, SiteHeader } from '../../Chrome';
import { clipFacts } from '../../clip-facts';
import { siteHost } from '../../../video/layout';
import { SITE_URL, loudestLine, repoLink, shownName } from '../../site';
import { ClipView } from './ClipView';
import { Progress } from './Progress';

export const dynamic = 'force-dynamic';

/**
 * Title and description for link previews: the token and the clip's biggest line.
 * The preview picture is drawn by opengraph-image.tsx next to this file.
 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const clip = await getClip(id);
  // A clip still being made, or no clip at all: nothing for a search engine to keep.
  if (!clip) return { title: 'On Comms', robots: { index: false } };
  const loudest = loudestLine(clip.lines);
  const title = `$${shownName(clip.token.symbol)} on comms`;
  const description = `${loudest ? `"${loudest.caption}" ` : ''}Football-style commentary where every line is a real onchain trade. Data by CoinGecko API.`;
  const url = `/clip/${clip.id}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: 'website', url, title, description, siteName: 'On Comms' },
    twitter: { card: 'summary_large_image', title, description },
  };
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
          <ClipView clip={clip} facts={await clipFacts(id)} startAt={startAt} site={siteHost(SITE_URL)} origin={SITE_URL} repo={repoLink({ REPO_PUBLIC: process.env.REPO_PUBLIC })} />
        ) : (
          <Progress id={id} initial={{ stage: status!.stage, message: status!.message, createdAt: status!.createdAt, input: status!.input }} />
        )}
      </main>
      <SiteFooter />
    </>
  );
}
