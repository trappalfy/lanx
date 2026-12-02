'use client';

import { useMarkets } from '@/lib/client/live';

export function HeroMetrics({ className, minBudget, fee }: { className?: string; minBudget: number; fee: string | null }) {
  const m = useMarkets(30_000);
  return (
    <ul className={className}>
      <li>{m.data ? `${m.data.length} markets` : '– markets'}</li>
      <li>From ${minBudget}</li>
      <li>{fee ? `Fee ${fee}` : 'No Lanx fee'}</li>
    </ul>
  );
}
