'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { PrivyProvider, useConnectWallet as usePrivyConnect, usePrivy, type PrivyClientConfig } from '@privy-io/react-auth';
import { WagmiProvider as PrivyWagmiProvider } from '@privy-io/wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useConnect, useConnectors, WagmiProvider } from 'wagmi';
import { toast } from '@/lib/client/toasts';
import { chains, plainWagmiConfig, privyWagmiConfig } from '@/lib/client/wagmi';
import { ConnectContext } from '@/lib/client/wallet';
import { site } from '@/lib/site';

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

function PrivyConnect({ children }: { children: ReactNode }) {
  const { ready } = usePrivy();
  const { connectWallet } = usePrivyConnect();
  // Opened before it is ready, the Privy window stays empty. A click made earlier waits.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked || !ready) return;
    setAsked(false);
    connectWallet({ description: 'Lanx only asks it for signatures.' });
  }, [asked, ready, connectWallet]);
  useEffect(() => {
    if (!asked) return;
    const late = setTimeout(() => {
      setAsked(false);
      toast('The wallet window did not load. Check your connection or ad blocker, then reload the page.', 'bad');
    }, 10_000);
    return () => clearTimeout(late);
  }, [asked]);
  return <ConnectContext value={() => setAsked(true)}>{children}</ConnectContext>;
}

function PlainConnect({ children }: { children: ReactNode }) {
  const connectors = useConnectors();
  const { connect } = useConnect();
  const open = () => {
    // The first wallet that announced itself, else whatever sits in window.ethereum.
    const connector = connectors.find((c) => c.id !== 'injected') ?? connectors[0];
    if (connector) connect({ connector }, { onError: (e) => toast(/rejected|denied/i.test(e.message) ? 'Connection declined.' : 'No browser wallet found.', 'bad') });
  };
  return <ConnectContext value={open}>{children}</ConnectContext>;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } }));
  if (!site.privyAppId)
    return (
      <QueryClientProvider client={client}>
        <WagmiProvider config={plainWagmiConfig}>
          <PlainConnect>{children}</PlainConnect>
        </WagmiProvider>
      </QueryClientProvider>
    );
  return (
    <PrivyProvider appId={site.privyAppId} config={privyConfig}>
      <QueryClientProvider client={client}>
        <PrivyWagmiProvider config={privyWagmiConfig}>
          <PrivyConnect>{children}</PrivyConnect>
        </PrivyWagmiProvider>
      </QueryClientProvider>
    </PrivyProvider>
  );
}
