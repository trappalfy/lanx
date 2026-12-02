'use client';

import { dismiss, useToasts } from '@/lib/client/toasts';
import styles from './toasts.module.css';

export function Toasts() {
  const items = useToasts((s) => s.items);
  return (
    <div className={styles.stack} role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={styles.toast} data-tone={t.tone}>
          <p>{t.text}</p>
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
