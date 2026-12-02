import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { inter, mono, newsreader } from '@/lib/fonts';
import { site } from '@/lib/site';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: { default: 'Lanx · Pick a side, or take both', template: '%s · Lanx' },
  description: 'Up, down or both ways at once, on any Hyperliquid market. Set a budget and trade the move.',
  applicationName: 'Lanx',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '32x32' },
      { url: '/brand/icon-192.png', type: 'image/png', sizes: '192x192' },
      { url: '/brand/icon-512.png', type: 'image/png', sizes: '512x512' },
    ],
    apple: '/brand/icon-180.png',
  },
  openGraph: {
    type: 'website',
    siteName: 'Lanx',
    title: 'Lanx · Pick a side, or take both',
    description: 'Up, down or both ways at once, on any Hyperliquid market. Set a budget and trade the move.',
    images: [{ url: '/brand/og.png', width: 1200, height: 630, alt: 'Pick a side, or take both.' }],
  },
  twitter: { card: 'summary_large_image', images: ['/brand/og.png'] },
};

export const viewport: Viewport = { themeColor: '#03211C', colorScheme: 'dark', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${inter.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
