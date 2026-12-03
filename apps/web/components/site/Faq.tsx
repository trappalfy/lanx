import { faq } from '@/lib/copy';
import { showTicker, site } from '@/lib/site';
import styles from './faq.module.css';

export function Faq({ fee }: { fee: string | null }) {
  return (
    <div className={styles.list}>
      {faq(fee, showTicker ? site.ticker : null).map((f) => (
        <details key={f.q} name="faq">
          <summary>
            {f.q}
            <i aria-hidden="true" />
          </summary>
          <p>{f.a}</p>
        </details>
      ))}
    </div>
  );
}
