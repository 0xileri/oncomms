import type { MetadataRoute } from 'next';
import { SITE_URL } from './site';

// The address comes from the server's settings, so it is read on each request, not when the site is built.
export const dynamic = 'force-dynamic';

/** Pages may be crawled. The API routes are data and files, not pages. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: '/api/' },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
