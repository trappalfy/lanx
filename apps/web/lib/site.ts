/** Public, non-secret settings. Values marked [OWNER] stay empty until the owner sets them. */
export const site = {
  url: process.env.NEXT_PUBLIC_SITE_URL || 'https://lanx.fun',
  appLive: process.env.NEXT_PUBLIC_APP_LIVE === 'true',
  xUrl: process.env.NEXT_PUBLIC_X_URL || '', // [OWNER]
  ticker: process.env.NEXT_PUBLIC_TOKEN_TICKER || '', // [OWNER]
  tokenCa: process.env.NEXT_PUBLIC_TOKEN_CA || '', // [OWNER]
  wcProjectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || '', // [OWNER]
  explorer: (process.env.NEXT_PUBLIC_ELYSIUM_EXPLORER_URL || 'https://elysium.kinetiq.xyz/explorer').replace(/\/$/, ''),
};

/** Shown only when both are set. */
export const showTicker = site.ticker !== '' && site.tokenCa !== '';

export const txUrl = (hash: string) => `${site.explorer}/tx/${hash}`;
