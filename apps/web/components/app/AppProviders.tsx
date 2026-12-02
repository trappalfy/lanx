'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PrivyProvider, useConnectWallet as usePrivyConnect, usePrivy, type PrivyClientConfig } from '@privy-io/react-auth';
import { WagmiProvider as PrivyWagmiProvider } from '@privy-io/wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useConnect, useConnectors, WagmiProvider, type Connector } from 'wagmi';
import { toast } from '@/lib/client/toasts';
import { chains, plainWagmiConfig, privyWagmiConfig } from '@/lib/client/wagmi';
import { ConnectContext } from '@/lib/client/wallet';
import { site } from '@/lib/site';
import styles from './walletPicker.module.css';

// Privy only connects the user's own wallet. No Privy account is made; the sign-in is ours.
const privyConfig: PrivyClientConfig = {
  loginMethods: ['wallet'],
  supportedChains: [...chains],
  appearance: {
    theme: '#072a25',
    accentColor: '#50D2C1',
    walletChainType: 'ethereum-only',
    walletList: ['detected_ethereum_wallets', 'metamask', 'wallet_connect_qr'],
  },
  embeddedWallets: { ethereum: { createOnLogin: 'off' } },
};

const NO_WALLET = 'No wallet extension found. Open this page in the browser where your wallet is installed.';
const PLAIN_KEY = 'lanx.plain';

/** Is there a wallet extension in this browser? Those that follow EIP-6963 answer at once. */
function hasExtension(): boolean {
  let found = 'ethereum' in window;
  const hit = () => {
    found = true;
  };
  window.addEventListener('eip6963:announceProvider', hit);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  window.removeEventListener('eip6963:announceProvider', hit);
  return found;
}

function PrivyConnect({ onFail, children }: { onFail: () => void; children: ReactNode }) {
  const { ready } = usePrivy();
  const { connectWallet } = usePrivyConnect();
  // Opened before it is ready, the Privy window stays empty. A click made earlier waits.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked || !ready) return;
    setAsked(false);
    connectWallet({ description: 'Lanx only asks it for signatures.' });
  }, [asked, ready, connectWallet]);
  // Privy may be blocked in this browser. Then the extension is connected without it.
  useEffect(() => {
    if (!asked) return;
    const late = setTimeout(() => {
      setAsked(false);
      if (hasExtension()) onFail();
      else toast(NO_WALLET, 'bad');
    }, 6000);
    return () => clearTimeout(late);
  }, [asked, onFail]);
  return <ConnectContext value={() => setAsked(true)}>{children}</ConnectContext>;
}

/** Wallet extensions only, without Privy. */
function PlainConnect({ now, children }: { now: boolean; children: ReactNode }) {
  const connectors = useConnectors();
  const { connect } = useConnect();
  const [asked, setAsked] = useState(now);
  const dlg = useRef<HTMLDialogElement>(null);
  const named = connectors.filter((c) => c.id !== 'injected');
  const use = (connector: Connector) => {
    dlg.current?.close();
    connect({ connector }, { onError: (e) => toast(/rejected|denied/i.test(e.message) ? 'Connection declined.' : NO_WALLET, 'bad') });
  };
  // Extensions announce themselves just after the page starts.
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => {
      setAsked(false);
      const only = named.length > 1 ? null : (named[0] ?? connectors[0]);
      if (only) use(only);
      else dlg.current?.showModal();
    }, 300);
    return () => clearTimeout(t);
  });
  return (
    <ConnectContext value={() => setAsked(true)}>
      {children}
      <dialog ref={dlg} className={styles.dialog} aria-label="Select your wallet" onClick={(e) => e.target === e.currentTarget && dlg.current?.close()}>
        <p>Select your wallet</p>
        {named.map((c) => (
          <button key={c.uid} type="button" onClick={() => use(c)}>
            {c.name}
          </button>
        ))}
      </dialog>
    </ConnectContext>
  );
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } }));
  // 'asked' connects at once, 'kept' is the same choice after a reload.
  const [plain, setPlain] = useState<'asked' | 'kept' | null>(null);
  useEffect(() => {
    if (sessionStorage.getItem(PLAIN_KEY)) setPlain('kept');
  }, []);
  const [onFail] = useState(() => () => {
    sessionStorage.setItem(PLAIN_KEY, '1');
    setPlain('asked');
  });
  if (!site.privyAppId || plain)
    return (
      <QueryClientProvider client={client}>
        <WagmiProvider config={plainWagmiConfig}>
          <PlainConnect now={plain === 'asked'}>{children}</PlainConnect>
        </WagmiProvider>
      </QueryClientProvider>
    );
  return (
    <PrivyProvider appId={site.privyAppId} config={privyConfig}>
      <QueryClientProvider client={client}>
        <PrivyWagmiProvider config={privyWagmiConfig}>
          <PrivyConnect onFail={onFail}>{children}</PrivyConnect>
        </PrivyWagmiProvider>
      </QueryClientProvider>
    </PrivyProvider>
  );
}
