import type { ReactNode } from 'react';
import { Prose } from '@/components/site/Prose';
import styles from '../docs/docs.module.css';

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`wrap ${styles.page}`}>
      <Prose>{children}</Prose>
    </div>
  );
}
