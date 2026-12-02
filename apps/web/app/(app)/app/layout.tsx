import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { AppFooter } from '@/components/app/AppFooter';
import { AppHeader } from '@/components/app/AppHeader';
import { AppProviders } from '@/components/app/AppProviders';
import { Toasts } from '@/components/app/Toasts';
import { Water } from '@/components/water/Water';
import styles from './layout.module.css';

export const metadata: Metadata = { title: 'Trade' };

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      <div className={styles.shell}>
        <div className={styles.bg}>
          <Water quiet gain={0.55} light={[0.5, 0.98]} />
        </div>
        <AppHeader />
        <main className={styles.main}>
          <Suspense>{children}</Suspense>
        </main>
        <AppFooter />
      </div>
      <Toasts />
    </AppProviders>
  );
}
