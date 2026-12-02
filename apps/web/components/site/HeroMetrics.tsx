'use client';

import { useMarkets } from '@/lib/client/live';

export function HeroMetrics({ className }: { className?: string }) {
  const m = useMarkets(30_000);
  return (
    <ul className={className}>
      <li>{m.data ? `${m.data.length} markets` : '– markets'}</li>
      <li>From $20</li>
      <li>Fee 0.05%</li>
    </ul>
  );
}
