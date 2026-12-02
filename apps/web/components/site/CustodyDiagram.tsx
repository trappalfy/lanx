import styles from './custody.module.css';

/** Wallet, account, key. The money sits in the middle box and nowhere else. */
export function CustodyDiagram() {
  return (
    <div className={styles.diagram}>
      <div className={styles.node}>
        <h3>Your wallet</h3>
        <p>Signs every open and every close.</p>
      </div>
      <div className={styles.link}>
        <span>owns</span>
      </div>
      <div className={`${styles.node} ${styles.vault}`}>
        <h3>Your Hyperliquid account</h3>
        <p>Your USDC is here.</p>
      </div>
      <div className={`${styles.link} ${styles.back}`}>
        <span>trades</span>
      </div>
      <div className={styles.node}>
        <h3>Lanx trading key</h3>
        <dl>
          <div>
            <dt>Open, resize, close</dt>
            <dd>yes</dd>
          </div>
          <div>
            <dt>Withdraw, send</dt>
            <dd>no</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
