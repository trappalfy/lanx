import styles from './budgetBar.module.css';

/** Budget used, with the three levels the engine acts on. */
export function BudgetBar({ used }: { used: number }) {
  const pct = Math.max(0, Math.min(1, used)) * 100;
  return (
    <div className={styles.wrap}>
      <div className={styles.bar} role="meter" aria-label="Budget used" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${pct}%` }} data-hot={pct >= 70} />
        {[70, 90, 97].map((m) => (
          <i key={m} style={{ left: `${m}%` }} />
        ))}
      </div>
    </div>
  );
}
