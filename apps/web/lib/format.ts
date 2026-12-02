/** Price with the precision Hyperliquid uses: five significant figures. */
export function fmtPx(x: number | null | undefined): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  const a = Math.abs(x);
  const d = a >= 10_000 ? 0 : a >= 1000 ? 1 : a >= 100 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.1 ? 5 : 6;
  return x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtUsd(x: number | null | undefined, d = 2): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  const s = Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  return `${x < 0 ? '-' : ''}$${s}`;
}

export function fmtCompactUsd(x: number): string {
  const a = Math.abs(x);
  if (a >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(x / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(x / 1e3).toFixed(1)}K`;
  return `$${x.toFixed(0)}`;
}

export function fmtPct(x: number | null | undefined, d = 2, signed = true): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  const v = (x * 100).toFixed(d);
  return `${signed && x > 0 ? '+' : ''}${v}%`;
}

/** Option size in coins: enough digits to be meaningful, never scientific. */
export function fmtSize(q: number | null | undefined): string {
  if (q === null || q === undefined || !Number.isFinite(q)) return '–';
  const a = Math.abs(q);
  const d = a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : a >= 0.1 ? 4 : a >= 0.01 ? 5 : 6;
  return q.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function shortHash(h: string): string {
  return h.length > 14 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h;
}

export function shortAddr(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export const displayName = (coin: string) => (coin.includes(':') ? (coin.split(':')[1] as string) : coin);
