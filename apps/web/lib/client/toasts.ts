'use client';

import { create } from 'zustand';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'ok' | 'bad';
}

let next = 1;

export const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }));

export function toast(text: string, tone: Toast['tone'] = 'info', ms = 6000): number {
  const id = next++;
  useToasts.setState((s) => ({ items: [...s.items.slice(-3), { id, text, tone }] }));
  if (ms > 0) setTimeout(() => dismiss(id), ms);
  return id;
}

export function dismiss(id: number) {
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));
}
