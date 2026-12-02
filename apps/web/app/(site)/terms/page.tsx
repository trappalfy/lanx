import type { Metadata } from 'next';
import { Prose } from '@/components/site/Prose';
import styles from '../docs/docs.module.css';

export const metadata: Metadata = { title: 'Terms' };

// TODO [OWNER]: legal text.
export default function Terms() {
  return (
    <div className={`wrap ${styles.page}`}>
      <Prose>
        <h1>Terms</h1>
        <p>The terms of use are not published yet. They will be posted here before launch.</p>
      </Prose>
    </div>
  );
}
