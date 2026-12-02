import type { ReactNode } from 'react';
import { Providers } from '@/components/Providers';
import { Footer } from '@/components/site/Footer';
import { Header } from '@/components/site/Header';

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <Providers>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <Header />
      <main id="main">{children}</main>
      <Footer />
    </Providers>
  );
}
