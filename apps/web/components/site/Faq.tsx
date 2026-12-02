import { faq } from '@/lib/copy';
import styles from './faq.module.css';

export function Faq() {
  return (
    <div className={styles.list}>
      {faq.map((f) => (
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
