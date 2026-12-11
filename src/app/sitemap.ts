import type { MetadataRoute } from 'next';
import { listClips } from '../server/store';
import { SITE_URL } from './site';

// Clips are added while the site runs, so the list is built on each request.
export const dynamic = 'force-dynamic';

/** The home page and the newest finished clips. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const clips = await listClips(50);
  return [
    { url: `${SITE_URL}/`, changeFrequency: 'hourly', priority: 1 },
    ...clips.map((c) => ({ url: `${SITE_URL}/clip/${c.id}`, lastModified: new Date(c.window.to * 1000), changeFrequency: 'yearly' as const, priority: 0.6 })),
  ];
}
