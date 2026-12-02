import type { NextConfig } from 'next';
import createMDX from '@next/mdx';

const dev = process.env.NODE_ENV === 'development';

const hlApi = process.env.NEXT_PUBLIC_HL_API_URL || 'https://api.hyperliquid.xyz';
const hlWs = process.env.NEXT_PUBLIC_HL_WS_URL || 'wss://api.hyperliquid.xyz/ws';
// A wallet must never sign for one network while the server reads another.
const hosts = [hlApi, hlWs, process.env.HL_API_URL || hlApi].map((u) => new URL(u).hostname);
if (new Set(hosts).size > 1) throw new Error(`Hyperliquid addresses are on different networks: ${hosts.join(', ')}`);

// Only what the product talks to: Hyperliquid, Derive, Elysium RPC, our API, WalletConnect.
const connect = [
  "'self'",
  new URL(hlApi).origin,
  new URL(hlWs).origin,
  'https://api.derive.xyz',
  'https://rpc.elysium.kinetiq.xyz',
  'https://elysium-mainnet.g.alchemy.com',
  'https://*.walletconnect.com',
  'https://*.walletconnect.org',
  'wss://*.walletconnect.com',
  'wss://*.walletconnect.org',
  ...(dev ? ['ws:', 'http://localhost:*'] : []),
].join(' ');

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${connect}`,
  'frame-src https://verify.walletconnect.com https://verify.walletconnect.org',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const config: NextConfig = {
  transpilePackages: ['@lanx/core', '@lanx/feeds', '@lanx/db'],
  pageExtensions: ['ts', 'tsx', 'mdx'],
  poweredByHeader: false,
  // Optional wallet SDKs pulled in by RainbowKit; their own optional imports do not resolve.
  turbopack: { resolveAlias: { '@base-org/account': './lib/stubs/empty.ts' } },
  agentRules: false,
  serverExternalPackages: ['postgres', 'pino-pretty'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          ...(dev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]),
        ],
      },
      { source: '/brand/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }] },
    ];
  },
};

export default createMDX({})(config);
