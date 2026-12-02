'use client';

import { connectorsForWallets } from '@rainbow-me/rainbowkit';
import { injectedWallet, metaMaskWallet, rabbyWallet, walletConnectWallet } from '@rainbow-me/rainbowkit/wallets';
import { defineChain } from 'viem';
import { arbitrum, base, bsc, mainnet, optimism, polygon } from 'viem/chains';
import { createConfig, custom } from 'wagmi';
import { site } from '@/lib/site';

const hyperEvm = defineChain({ id: 999, name: 'HyperEVM', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: ['https://rpc.hyperliquid.xyz/evm'] } } });
const elysium = defineChain({ id: 99901, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } } });

// Lanx only asks the wallet for signatures. Nothing is read from or sent to a chain here.
const off = custom({ request: () => Promise.reject(new Error('no rpc')) });

const wallets = site.wcProjectId ? [injectedWallet, metaMaskWallet, rabbyWallet, walletConnectWallet] : [injectedWallet, rabbyWallet];

export const wagmiConfig = createConfig({
  chains: [arbitrum, mainnet, base, optimism, polygon, bsc, hyperEvm, elysium],
  connectors: connectorsForWallets([{ groupName: 'Wallets', wallets }], { appName: 'Lanx', projectId: site.wcProjectId || 'none' }),
  transports: { [arbitrum.id]: off, [mainnet.id]: off, [base.id]: off, [optimism.id]: off, [polygon.id]: off, [bsc.id]: off, [hyperEvm.id]: off, [elysium.id]: off },
  ssr: true,
});
