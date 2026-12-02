import Link from 'next/link';
import { CustodyDiagram } from '@/components/site/CustodyDiagram';
import { Faq } from '@/components/site/Faq';
import { FloorBar } from '@/components/site/FloorBar';
import { HedgeScene } from '@/components/site/HedgeScene';
import { HeroMetrics } from '@/components/site/HeroMetrics';
import { HeroTicket } from '@/components/site/HeroTicket';
import { LedgerPreview } from '@/components/site/LedgerPreview';
import { MarketsTable } from '@/components/site/MarketsTable';
import { Products } from '@/components/site/Products';
import { Water } from '@/components/water/Water';
import { GAP, steps } from '@/lib/copy';
import { facts } from '@/lib/server/facts';
import { site } from '@/lib/site';
import styles from './page.module.css';

export default function Home() {
  return (
    <>
      <section className={styles.hero}>
        <Water />
        <div className={`wrap ${styles.heroGrid}`}>
          <div className={styles.heroText}>
            <h1 className={`display ${styles.h1}`}>
              Pick a side, <em>or take both.</em>
            </h1>
            <p className={styles.sub}>
              Up, down or both ways at once, on any Hyperliquid market. You choose the budget, and the budget is what&apos;s at risk.
              <a href="#floor" className={styles.note} aria-label="Note 1, about fast gaps">
                ¹
              </a>
            </p>
            <div className={styles.cta}>
              <Link href="/app" className="btn btn-primary">
                {site.appLive ? 'Open app' : 'Launching soon'}
              </Link>
              <a href="#how" className="btn btn-ghost">
                How it works
              </a>
            </div>
            <HeroMetrics className={styles.metrics} minBudget={facts.minBudget} fee={facts.fee} />
          </div>
          <div className={styles.heroCard}>
            <HeroTicket />
          </div>
        </div>
      </section>

      <section id="products" className={`${styles.section} ${styles.products}`}>
        <div className="wrap">
          <h2 className={`display ${styles.big}`}>
            One engine, <em>three ways to play a move.</em>
          </h2>
          <Products />
        </div>
      </section>

      <section id="how" className={`${styles.section} ${styles.how}`}>
        <div className="wrap">
          <h2 className={`display ${styles.h2}`}>
            What happens <em>after you click</em>
          </h2>
          <div className={styles.howGrid}>
            <ol className={styles.steps}>
              {steps.map((s, n) => (
                <li key={s}>
                  <span className="mono">0{n + 1}</span>
                  <p>{s}</p>
                </li>
              ))}
            </ol>
            <HedgeScene />
          </div>
        </div>
      </section>

      <section id="floor" className={`${styles.section} ${styles.floor}`}>
        <div className={`wrap ${styles.split}`}>
          <div>
            <h2 className={`display ${styles.h2}`}>
              Your budget <em>is the floor.</em>
            </h2>
            <div className={styles.prose}>
              <p>
                We check every position every few seconds. If losses reach 70% of the budget, and again at 90%, the option is resized to what&apos;s left. At 97% it
                closes.
              </p>
              <p>A stop order on Hyperliquid sits behind every position in case the engine is slow.</p>
              <p className={styles.gap}>¹ {GAP} We&apos;d rather say it here than in small print.</p>
            </div>
          </div>
          <FloorBar />
        </div>
      </section>

      <section id="custody" className={`${styles.section} ${styles.custody}`}>
        <div className="wrap">
          <div className={styles.head}>
            <h2 className={`display ${styles.h2}`}>
              Your money stays <em>on Hyperliquid.</em>
            </h2>
            <div className={styles.prose}>
              <p>
                Your USDC never leaves your own Hyperliquid account. You approve a trading key for Lanx. It can open, resize and close positions, and you can revoke
                it on Hyperliquid at any time. It can&apos;t withdraw or send your funds.
              </p>
              <p>Tip: use a wallet just for Lanx. The key can trade your whole Hyperliquid account.</p>
            </div>
          </div>
          <CustodyDiagram />
        </div>
      </section>

      <section id="ledger" className={`${styles.section} ${styles.ledger}`}>
        <div className={`wrap ${styles.split}`}>
          <div>
            <h2 className={`display ${styles.h2}`}>
              Every move, <em>on the record.</em>
            </h2>
            <div className={styles.prose}>
              <p>
                The engine writes every open, resize and close into a batch.{' '}
                {facts.anchored
                  ? 'Each batch is hashed and anchored on Elysium, so anyone can check that what we show is what happened.'
                  : 'Each batch is hashed, and anyone can download it.'}
              </p>
            </div>
          </div>
          <LedgerPreview />
        </div>
      </section>

      <section id="markets" className={`${styles.section} ${styles.markets}`}>
        <div className="wrap">
          <div className={styles.head}>
            <h2 className={`display ${styles.h2}`}>
              Any market, <em>any direction.</em>
            </h2>
            <div className={styles.prose}>
              <p>Crypto, stocks, indices and commodities listed on Hyperliquid.</p>
            </div>
          </div>
          <MarketsTable />
        </div>
      </section>

      <section id="faq" className={`${styles.section} ${styles.faq}`}>
        <div className={`wrap ${styles.faqGrid}`}>
          <h2 className={`display ${styles.h2}`}>Questions</h2>
          <Faq fee={facts.fee} />
        </div>
      </section>
    </>
  );
}
