import Link from 'next/link';
import { DISCLAIMER } from '@/lib/copy';
import { facts } from '@/lib/server/facts';
import { site } from '@/lib/site';
import { EngineStatus } from './EngineStatus';
import styles from './footer.module.css';

export function Footer() {
  return (
    <footer className={styles.footer}>
      <div className="wrap">
        <div className={styles.top}>
          <p className={styles.latin}>Lanx is Latin for one pan of a scale.</p>
          <nav className={styles.links} aria-label="Footer">
            <Link href="/app">App</Link>
            <Link href="/docs">Docs</Link>
            <Link href="/app/ledger">Ledger</Link>
            {site.xUrl && (
              <a href={site.xUrl} target="_blank" rel="noreferrer">
                X
              </a>
            )}
            <Link href="/terms">Terms</Link>
            <Link href="/privacy">Privacy</Link>
          </nav>
        </div>
        <p className={styles.word} aria-hidden="true">
          Lanx
        </p>
        <div className={styles.bottom}>
          <p>{facts.anchored ? 'Built on Hyperliquid. Anchored on Elysium.' : 'Built on Hyperliquid.'}</p>
          <EngineStatus />
          <p className={styles.disc}>{DISCLAIMER}</p>
        </div>
      </div>
    </footer>
  );
}
