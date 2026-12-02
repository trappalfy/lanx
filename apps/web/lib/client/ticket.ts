'use client';

import { create } from 'zustand';
import type { Kind } from '@lanx/core';

export const PRESETS = [20, 50, 100, 250];

interface TicketState {
  coin: string;
  kind: Kind;
  budget: number;
  /** Strike as a share of the price; 1 is at the money and follows it. */
  m: number;
  expiryId: string;
  /** Mobile: which screen is showing. */
  view: 'list' | 'market';
  sheet: boolean;
  set: (p: Partial<Omit<TicketState, 'set'>>) => void;
}

export const useTicket = create<TicketState>((set) => ({
  coin: 'BTC',
  kind: 'up',
  budget: 100,
  m: 1,
  expiryId: '7d',
  view: 'list',
  sheet: false,
  set: (p) => set(p),
}));
