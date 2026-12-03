'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAccount } from 'wagmi';
import { Wordmark } from '@/components/site/Header';
import { useEngineStatus } from '@/components/site/EngineStatus';
import { fmtUsd } from '@/lib/format';
import { site } from '@/lib/site';
import { useGuide } from '@/lib/client/guide';
import { useHlAccount } from '@/lib/client/trade';
import { ERR } from '@lanx/core';
import { MarketSearch } from './MarketSearch';
import { useOnboardingState } from './Onboarding';
import { WalletButton } from './WalletButton';
import styles from './appHeader.module.css';

const NAV = [
  { href: '/app', label: 'Trade' },
  { href: '/app/positions', label: 'Positions' },
  { href: '/app/ledger', label: 'Ledger' },
  { href: '/docs', label: 'Docs' },
];

export function AppHeader() {
  const path = usePathname();
  const router = useRouter();
  const openGuide = () => {
    useGuide.getState().set(true);
    if (path !== '/app') router.push('/app');
  };
  const { isConnected } = useAccount();
  const account = useHlAccount('');
  const status = useEngineStatus();
  const paper = status.data?.mode === 'paper' && status.data.state !== 'offline';
  const onboarding = useOnboardingState(status.data?.mode !== 'live');

  return (
    <>
      <header className={styles.header}>
        <Link href="/" aria-label="Lanx, home" className={styles.home}>
          <Wordmark />
        </Link>
        <nav className={styles.nav} aria-label="App">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined} data-tour={n.href === '/app/positions' ? 'open' : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        {paper && (
          <span className={styles.paper} title="Positions are simulated. No orders are sent.">
            Paper
          </span>
        )}
        <div className={styles.right}>
          <button type="button" className={styles.guide} onClick={openGuide} aria-label="How Lanx works, a short guide" title="Guide">
            ?
          </button>
          <MarketSearch />
          {isConnected && (
            <p className={styles.free}>
              <span>Free USDC</span> <b className="mono">{account.data ? fmtUsd(account.data.freeUsdc) : '–'}</b>
            </p>
          )}
          <WalletButton />
        </div>
      </header>
      {site.appLive && isConnected && onboarding.next && (
        <div className={styles.strip}>
          <p>
            <b>{onboarding.next.label}.</b> {onboarding.next.hint}
            {onboarding.next.id === 'signin' && (
              <>
                {' '}
                By signing in, you accept the <Link href="/terms">Terms</Link>.
              </>
            )}
          </p>
          <button type="button" disabled={onboarding.busy} onClick={onboarding.run}>
            {onboarding.busy ? 'Waiting for signature' : onboarding.next.label}
          </button>
        </div>
      )}
      {site.appLive && isConnected && !onboarding.next && onboarding.daysLeft !== null && onboarding.daysLeft <= 30 && (
        <div className={styles.strip}>
          <p>{ERR.keyExpires(onboarding.daysLeft).replace(/ Renew$/, '')}</p>
          <button type="button" disabled={onboarding.busy} onClick={onboarding.renew}>
            Renew trading key
          </button>
        </div>
      )}
      <nav className={styles.bottom} aria-label="App, mobile">
        {NAV.slice(0, 3).map((n) => (
          <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined} data-tour={n.href === '/app/positions' ? 'open' : undefined}>
            {n.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
