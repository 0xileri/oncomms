import type { Metadata, Viewport } from 'next';
import { Archivo, Archivo_Black, IBM_Plex_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

// Archivo Black is the display face of the rendered video, so the site uses the same one.
const display = Archivo_Black({ weight: '400', subsets: ['latin'], variable: '--ff-display', display: 'swap' });
const body = Archivo({ subsets: ['latin'], variable: '--ff-body', display: 'swap' });
const mono = IBM_Plex_Mono({ weight: ['400', '500'], subsets: ['latin'], variable: '--ff-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'On Comms',
  description: 'Football-style commentary clips for Solana tokens, where every line is a real onchain event.',
};

export const viewport: Viewport = {
  themeColor: '#f3ead8',
  colorScheme: 'light',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
