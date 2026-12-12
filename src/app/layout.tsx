import type { Metadata, Viewport } from 'next';
import { Archivo, Archivo_Black, IBM_Plex_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';
import './motion.css';
import { MOTION_SCRIPT } from './motion-script';
import { SITE_DESCRIPTION, SITE_URL } from './site';

// Archivo Black is the display face of the rendered video, so the site uses the same one.
const display = Archivo_Black({ weight: '400', subsets: ['latin'], variable: '--ff-display', display: 'swap' });
const body = Archivo({ subsets: ['latin'], variable: '--ff-body', display: 'swap' });
const mono = IBM_Plex_Mono({ weight: ['400', '500'], subsets: ['latin'], variable: '--ff-mono', display: 'swap' });

// Link previews: every page gets these unless it sets its own. The picture comes from opengraph-image.tsx.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'On Comms',
  description: SITE_DESCRIPTION,
  applicationName: 'On Comms',
  openGraph: { type: 'website', siteName: 'On Comms', title: 'On Comms', description: SITE_DESCRIPTION },
  twitter: { card: 'summary_large_image', title: 'On Comms', description: SITE_DESCRIPTION },
};

export const viewport: Viewport = {
  themeColor: '#f3ead8',
  colorScheme: 'light',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The motion class is added by the script below before the first paint, so the server and the browser differ on purpose.
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* A fixed string, no data in it. */}
        <script dangerouslySetInnerHTML={{ __html: MOTION_SCRIPT }} />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
