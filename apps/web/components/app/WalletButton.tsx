'use client';

import { useEffect, useRef, useState } from 'react';
import { useAccount, useDisconnect } from 'wagmi';
import { shortAddr } from '@/lib/format';
import { toast } from '@/lib/client/toasts';
import { useConnectWallet } from '@/lib/client/wallet';
import styles from './walletButton.module.css';

export function WalletButton() {
  const { address } = useAccount();
  const { disconnect } = useDisconnect();
  const connect = useConnectWallet();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', out);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', out);
    };
  }, [open]);

  if (!address)
    return (
      <button type="button" className={`btn btn-primary ${styles.connect}`} onClick={connect}>
        Connect
      </button>
    );
  return (
    <div ref={box} className={styles.box}>
      <button type="button" className={`btn btn-ghost ${styles.connect}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {shortAddr(address)}
      </button>
      {open && (
        <div className={styles.menu}>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              navigator.clipboard.writeText(address).then(
                () => toast('Address copied.', 'ok', 2500),
                () => toast('Could not copy the address.', 'bad'),
              );
            }}
          >
            Copy address
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
