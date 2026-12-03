import type { ReactNode } from 'react';
import { Prose } from '@/components/site/Prose';
import styles from './docs.module.css';

const toc = [
  ['how-it-works', 'How it works'],
  ['pricing', 'Pricing'],
  ['volatility', 'Volatility'],
  ['the-floor', 'The floor'],
  ['fees', 'Fees'],
  ['margin', 'Margin'],
  ['limits', 'Limits'],
  ['expiry-and-renewal', 'Expiry and renewal'],
  ['risks', 'Risks'],
  ['ledger-and-verification', 'Ledger and verification'],
];

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`wrap ${styles.page} ${styles.grid}`}>
      <nav className={styles.toc} aria-label="On this page">
        {toc.map(([id, label]) => (
          <a key={id} href={`#${id}`}>
            {label}
          </a>
        ))}
      </nav>
      <Prose>{children}</Prose>
    </div>
  );
}
