import { DEFAULT_CONFIG, type VolSurface } from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import type { Market } from '@lanx/feeds';
import type { Executor } from '../src/hl/executor';
import type { Tick } from '../src/hl/feed';
import { paperExecutor } from '../src/hl/paper';
import type { PosCtx } from '../src/loop/position';
import type { NewAction, Store } from '../src/loop/store';

export const DAY = 86_400_000;
export const T0 = Date.UTC(2026, 10, 20, 12);

export const BTC: Market = {
  coin: 'BTC', symbol: 'BTC', dex: '', szDecimals: 5, maxLeverage: 40, cls: 'crypto', category: '', asset: 0, marginMode: 'cross', growthMode: false,
  mark: 100_000, oracle: 100_000, mid: 100_000, prevDay: 100_000, funding: 0.0000125, volume24h: 1e9, openInterest: 1e9,
};

export const surface: VolSurface = { coin: 'BTC', source: 'realized', ts: T0, base: 0.5, chain: [] };

export function position(over: Partial<PositionRow> = {}): PositionRow {
  return {
    id: '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9', userAddress: '0x00000000000000000000000000000000000000aa', coin: 'BTC', dex: '', kind: 'up', strike: 100_000,
    expiry: new Date(T0 + 7 * DAY), budgetUsd: 100, q: 0.03, qInitial: 0.03, sigmaUsed: 0.6, volSource: 'realized', shrinks: 0, status: 'open', closeReason: null,
    lossUsd: 0, pnlUsd: 0, feesUsd: 0, fundingUsd: 0, intentSig: null, intentNonce: null, openedAt: new Date(T0), closedAt: null, held: 0, cashUsd: 0, lastMark: null,
    leverage: 20, marginUsd: 1000, stopPx: null, stopCloid: null, fundingAt: T0, paper: true, resyncAt: null, note: null, createdAt: new Date(T0), ...over,
  };
}

export interface Rec extends NewAction {
  id: number;
  fill: { heldAfter: number; px: number | null; sz: number | null; fee: number; builderFee: number; feePending?: boolean } | null;
}

export function memStore() {
  const list: Rec[] = [];
  const store: Store = {
    async openAction(a) {
      list.push({ ...a, id: list.length + 1, fill: null });
      return list.length;
    },
    async settle(id, fill) {
      (list[id - 1] as Rec).fill = fill;
    },
    async save() {},
    async giveUp(ids) {
      for (const id of ids) ((list[id - 1] as Rec).fill as { feePending?: boolean }).feePending = false;
    },
    async fees(rows) {
      for (const r of rows) Object.assign((list[r.id - 1] as Rec).fill as object, { fee: r.fee, builderFee: r.builderFee, feePending: false });
    },
  };
  return { list, store, types: () => list.map((x) => x.type) };
}

export function context(over: Partial<PosCtx> & { exec?: Executor } = {}) {
  const mem = memStore();
  const alerts: string[] = [];
  const clock = { now: T0 };
  const ctx: PosCtx = {
    cfg: DEFAULT_CONFIG, exec: paperExecutor(DEFAULT_CONFIG.lanxFee), store: mem.store, alert: async (k) => void alerts.push(k), now: () => clock.now,
    keyValidUntil: () => null, retryAt: new Map(), checkedAt: new Map(), owed: { order() {}, closed() {} }, ...over,
  };
  return { ctx, mem, alerts, clock };
}

export const at = (mark: number, over: Partial<Tick> = {}): Tick => ({ mark, oracle: mark, funding: 0, at: T0, ...over });
