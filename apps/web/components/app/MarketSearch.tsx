'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { fmtPx } from '@/lib/format';
import { useMarkets } from '@/lib/client/live';
import { useTicket } from '@/lib/client/ticket';
import styles from './marketSearch.module.css';

export function MarketSearch() {
  const dlg = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const markets = useMarkets();
  const set = useTicket((s) => s.set);
  const router = useRouter();
  const path = usePathname();

  const open = () => {
    setQ('');
    setHi(0);
    dlg.current?.showModal();
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (dlg.current?.open) dlg.current.close();
        else open();
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (markets.data ?? []).filter((m) => !s || m.symbol.toLowerCase().includes(s)).slice(0, 12);
  }, [markets.data, q]);

  const pick = (coin: string) => {
    set({ coin, m: 1, view: 'market' });
    dlg.current?.close();
    if (path !== '/app') router.push('/app');
  };

  return (
    <>
      <button type="button" className={styles.trigger} onClick={open} aria-label="Search markets">
        <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M10 10l3.5 3.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <span>Search</span>
        <kbd>⌘K</kbd>
      </button>
      <dialog ref={dlg} className={styles.dialog} aria-label="Search markets" onClick={(e) => e.target === e.currentTarget && dlg.current?.close()}>
        <input
          autoFocus
          value={q}
          placeholder="Search markets"
          aria-label="Search markets"
          onChange={(e) => {
            setQ(e.target.value);
            setHi(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setHi((h) => Math.min(rows.length - 1, h + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setHi((h) => Math.max(0, h - 1));
            } else if (e.key === 'Enter' && rows[hi]) pick(rows[hi].coin);
          }}
        />
        <ul>
          {rows.map((m, n) => (
            <li key={m.coin}>
              <button type="button" data-hi={n === hi} onMouseEnter={() => setHi(n)} onClick={() => pick(m.coin)}>
                <span>{m.symbol}</span>
                <small>{m.cls}</small>
                <span className="mono">{fmtPx(m.mark)}</span>
              </button>
            </li>
          ))}
          {rows.length === 0 && <li className={styles.none}>No market called &quot;{q}&quot;.</li>}
        </ul>
      </dialog>
    </>
  );
}
