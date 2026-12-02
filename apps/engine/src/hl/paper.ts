import { roundSz } from '@lanx/core';
import { takerFee, type Executor, type Fill } from './executor';

const SLIPPAGE = 0.0002;

/** Simulated fills at the live mark. Nothing leaves this process. */
export function paperExecutor(lanxFee: number): Executor {
  return {
    paper: true,
    async prepare() {},
    async order({ sz, mark, market, p, reduceOnly }): Promise<Fill> {
      let s = roundSz(sz, market.szDecimals, 'nearest');
      if (reduceOnly) s = Math.sign(s) * Math.min(Math.abs(s), Math.abs(p.held));
      if (s === 0) return { sz: 0, px: 0, fee: 0, builderFee: 0 };
      const px = mark * (1 + Math.sign(s) * SLIPPAGE);
      const notional = Math.abs(s) * px;
      return { sz: s, px, fee: notional * takerFee(market), builderFee: notional * lanxFee };
    },
    async setStop(p, _market, px) {
      return px === null ? null : (p.stopCloid ?? `paper-${p.id}`);
    },
    async ensureMargin(p, _market, target) {
      const margin = Math.max(p.marginUsd, target);
      return { margin, added: margin - p.marginUsd };
    },
    async actual() {
      return null;
    },
    async ledger() {
      return null;
    },
    async sweep() {},
    forget() {},
    async lookup() {
      return { sz: 0, px: 0, fee: 0, builderFee: 0 };
    },
  };
}
