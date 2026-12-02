'use client';

import { createConfig as createPrivyConfig } from '@privy-io/wagmi';
import { defineChain } from 'viem';
import { arbitrum, base, bsc, mainnet, optimism, polygon } from 'viem/chains';
import { createConfig, custom } from 'wagmi';
import { injected } from 'wagmi/connectors';

const hyperEvm = defineChain({ id: 999, name: 'HyperEVM', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: ['https://rpc.hyperliquid.xyz/evm'] } } });
const elysium = defineChain({ id: 99901, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } } });

// Lanx only asks the wallet for signatures. Nothing is read from or sent to a chain here.
const off = custom({ request: () => Promise.reject(new Error('no rpc')) });

export const chains = [arbitrum, mainnet, base, optimism, polygon, bsc, hyperEvm, elysium] as const;
const transports = { [arbitrum.id]: off, [mainnet.id]: off, [base.id]: off, [optimism.id]: off, [polygon.id]: off, [bsc.id]: off, [hyperEvm.id]: off, [elysium.id]: off };

/** Privy brings the wallets. */
export const privyWagmiConfig = createPrivyConfig({ chains, transports });
/** Without a Privy app ID: browser wallets only. */
export const plainWagmiConfig = createConfig({ chains, transports, connectors: [injected()], ssr: true });
