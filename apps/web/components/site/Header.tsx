'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { showTicker, site } from '@/lib/site';
import { XLogo } from './XLogo';
import styles from './header.module.css';

const links = [
  { href: '/#how', label: 'How it works' },
  { href: '/#products', label: 'Products' },
  { href: '/app/ledger', label: 'Ledger' },
  { href: '/docs', label: 'Docs' },
];

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={[styles.brand, className].filter(Boolean).join(' ')}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/mark.svg" alt="" width={26} height={27} />
      <span className={styles.word}>Lanx</span>
    </span>
  );
}

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  // The token's link once the ticker and contract are set. Until then a note sits by the buttons on the right.
  const ticker = showTicker ? (
    <a href={`${site.explorer}/address/${site.tokenCa}`} target="_blank" rel="noreferrer" className={styles.ticker} onClick={() => setOpen(false)}>
      ${site.ticker}
    </a>
  ) : null;
  const note = showTicker ? null : <span className={styles.noToken}>Token not live yet</span>;

  return (
    <header className={styles.header}>
      <div className={styles.bar} data-scrolled={scrolled || open}>
        <Link href="/" aria-label="Lanx, home" onClick={() => setOpen(false)}>
          <Wordmark />
        </Link>
        <nav className={styles.nav} aria-label="Main">
          {links.map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
          {ticker}
        </nav>
        <div className={styles.actions} data-live={site.appLive}>
          {note}
          {site.xUrl && (
            <a href={site.xUrl} target="_blank" rel="noreferrer" className={styles.social} aria-label="Lanx on X">
              <XLogo />
            </a>
          )}
          <Link href="/app" className={`btn btn-primary ${styles.cta}`}>
            {site.appLive ? 'Open app' : 'Launching soon'}
          </Link>
        </div>
        <button type="button" className={styles.burger} aria-expanded={open} aria-controls="mobile-nav" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((v) => !v)}>
          <span data-open={open} />
        </button>
      </div>
      <nav id="mobile-nav" className={styles.sheet} data-open={open} aria-label="Mobile" inert={!open}>
        {links.map((l) => (
          <Link key={l.href} href={l.href} onClick={() => setOpen(false)}>
            {l.label}
          </Link>
        ))}
        {ticker ?? note}
      </nav>
    </header>
  );
}
