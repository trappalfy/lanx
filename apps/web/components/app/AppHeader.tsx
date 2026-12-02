'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { useAccount } from 'wagmi';
import { Wordmark } from '@/components/site/Header';
import { useEngineStatus } from '@/components/site/EngineStatus';
import { fmtUsd, shortAddr } from '@/lib/format';
import { site } from '@/lib/site';
import { useHlAccount } from '@/lib/client/trade';
import { ERR } from '@lanx/core';
import { MarketSearch } from './MarketSearch';
import { useOnboardingState } from './Onboarding';
import styles from './appHeader.module.css';

const NAV = [
  { href: '/app', label: 'Trade' },
  { href: '/app/positions', label: 'Positions' },
  { href: '/app/ledger', label: 'Ledger' },
  { href: '/docs', label: 'Docs' },
];

export function AppHeader() {
  const path = usePathname();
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
            <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined}>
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
          <MarketSearch />
          {isConnected && (
            <p className={styles.free}>
              <span>Free USDC</span> <b className="mono">{account.data ? fmtUsd(account.data.freeUsdc) : '–'}</b>
            </p>
          )}
          <ConnectButton.Custom>
            {({ account: a, mounted, openAccountModal, openConnectModal }) => (
              <button type="button" className={`btn ${mounted && a ? 'btn-ghost' : 'btn-primary'} ${styles.connect}`} onClick={mounted && a ? openAccountModal : openConnectModal}>
                {mounted && a ? shortAddr(a.address) : 'Connect'}
              </button>
            )}
          </ConnectButton.Custom>
        </div>
      </header>
      {site.appLive && isConnected && onboarding.next && (
        <div className={styles.strip}>
          <p>
            <b>{onboarding.next.label}.</b> {onboarding.next.hint}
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
          <Link key={n.href} href={n.href} aria-current={path === n.href ? 'page' : undefined}>
            {n.label}
          </Link>
        ))}
      </nav>
    </>
  );
}
