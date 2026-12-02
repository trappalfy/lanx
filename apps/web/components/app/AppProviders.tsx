'use client';

import '@rainbow-me/rainbowkit/styles.css';
import type { ReactNode } from 'react';
import { darkTheme, RainbowKitProvider, type Theme } from '@rainbow-me/rainbowkit';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { WagmiProvider } from 'wagmi';
import { wagmiConfig } from '@/lib/client/wagmi';

const base = darkTheme({ accentColor: '#50D2C1', accentColorForeground: '#03211C', borderRadius: 'large', fontStack: 'system', overlayBlur: 'small' });
const theme: Theme = {
  ...base,
  colors: { ...base.colors, modalBackground: '#072a25', modalBorder: 'rgba(151,252,228,0.18)', modalText: '#F6FEFD', modalTextSecondary: 'rgba(246,254,253,0.64)', menuItemBackground: 'rgba(151,252,228,0.08)', profileForeground: '#0b352f', closeButtonBackground: 'rgba(151,252,228,0.08)' },
  fonts: { body: 'var(--sans)' },
};

export function AppProviders({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } }));
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={client}>
        <RainbowKitProvider theme={theme} modalSize="compact">
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
