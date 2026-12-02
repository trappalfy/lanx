'use client';

import { useQuery } from '@tanstack/react-query';
import type { EngineStatusView } from '@/lib/types';

export function useEngineStatus() {
  return useQuery({
    queryKey: ['status'],
    queryFn: async () => {
      const r = await fetch('/api/status');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as EngineStatusView;
    },
    refetchInterval: 20_000,
  });
}

const LABEL: Record<EngineStatusView['state'], string> = { live: 'live', paper: 'paper', paused: 'paused', offline: 'offline' };

export function EngineStatus({ className }: { className?: string }) {
  const s = useEngineStatus();
  return <p className={className}>Engine: {s.data ? LABEL[s.data.state] : '–'}</p>;
}
