import type { Metadata } from 'next';
import { Prose } from '@/components/site/Prose';
import styles from '../docs/docs.module.css';

export const metadata: Metadata = { title: 'Privacy' };

// TODO [OWNER]: legal text.
export default function Privacy() {
  return (
    <div className={`wrap ${styles.page}`}>
      <Prose>
        <h1>Privacy</h1>
        <p>The privacy policy is not published yet. It will be posted here before launch.</p>
      </Prose>
    </div>
  );
}
