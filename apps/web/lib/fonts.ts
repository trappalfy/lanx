import localFont from 'next/font/local';
import { Inter, JetBrains_Mono } from 'next/font/google';

export const newsreader = localFont({
  src: [
    { path: '../fonts/newsreader-latin-300-normal.woff2', weight: '300', style: 'normal' },
    { path: '../fonts/newsreader-latin-300-italic.woff2', weight: '300', style: 'italic' },
  ],
  variable: '--font-newsreader',
  display: 'swap',
  preload: true,
});
export const inter = Inter({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-inter', display: 'swap' });
export const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap', preload: false });
