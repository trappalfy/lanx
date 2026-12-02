import { ExchangeClient, HttpTransport, TransportError } from '@nktkas/hyperliquid';
import { ERR, iocPx, roundPx, USDC_TOKEN, wire, type CoreConfig, type HlNetwork } from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import { hlInfo, loadAccount, loadBuilderApproval, loadHlPositions, type HlPosition, type Market } from '@lanx/feeds';
import type { LocalAccount } from 'viem/accounts';
import { errText, log } from '../log';
import { isOurs, isStop, newStopCloid, takerFee, type Actual, type Executor, type Fill, type OrderReq } from './executor';

export interface HlFill {
  coin: string;
  px: string;
  sz: string;
  side: 'B' | 'A';
  time: number;
  fee: string;
  builderFee?: string;
  tid: number;
  cloid?: string;
  liquidation?: unknown;
}

interface Deps {
  apiUrl: string;
  network: HlNetwork;
  cfg: CoreConfig;
  /** Null, or a fee of 0, sends orders without the code. */
  builder: `0x${string}` | null;
  builderFeeF: number;
  /** The trading key of an account, decrypted for this call only. */
  signer: (user: string) => Promise<LocalAccount>;
}

const STATE_MS = 4000;
/** A changed size shows up in the account state within seconds; this catches trades by hand that net to zero. */
const FILLS_MS = 10 * 60_000;
const APPROVAL_MS = 60_000;
const STOP_SLIPPAGE = 0.1;
/** Hyperliquid drops an order that reaches it later than this. */
const ORDER_LIFE_MS = 10_000;
const NO_FILL: Fill = { sz: 0, px: 0, fee: 0, builderFee: 0 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fills of one order, or of one position, added up. `fee` excludes the builder part. */
export function sumFills(fills: HlFill[]): Fill & { cash: number } {
  let sz = 0, cash = 0, fee = 0, builderFee = 0, abs = 0, ntl = 0;
  for (const f of fills) {
    const s = (f.side === 'B' ? 1 : -1) * Number(f.sz);
    const b = Number(f.builderFee ?? 0);
    sz += s;
    cash -= s * Number(f.px);
    abs += Math.abs(s);
    ntl += Math.abs(s) * Number(f.px);
    builderFee += b;
    // Hyperliquid reports the total; the builder part is inside it.
    fee += Number(f.fee) - b;
  }
  return { sz, px: abs > 0 ? ntl / abs : 0, fee, builderFee, cash };
}

/** Reads the fills of a position the way reconciliation needs them. */
export function readFills(p: Pick<PositionRow, 'id' | 'resyncAt'>, fills: HlFill[]): Pick<Actual, 'liquidated' | 'stopFilled' | 'foreign' | 'ledger'> {
  const s = sumFills(fills);
  const accepted = p.resyncAt?.getTime() ?? 0;
  return {
    ledger: { held: s.sz, cash: s.cash, fees: s.fee + s.builderFee },
    liquidated: fills.some((f) => f.liquidation !== undefined && !isOurs(p.id, f.cloid)),
    stopFilled: fills.some((f) => isStop(p.id, f.cloid)),
    foreign: fills.some((f) => f.time > accepted && f.liquidation === undefined && !isOurs(p.id, f.cloid)),
  };
}

/** Real orders, signed by the trading key of each account. */
export function liveExecutor(d: Deps): Executor {
  const opts = { baseUrl: d.apiUrl };
  const transport = new HttpTransport({ apiUrl: d.apiUrl, isTestnet: d.network === 'Testnet', timeout: 8000 });
  const usdc = USDC_TOKEN[d.network];
  const state = new Map<string, { at: number; v: Promise<HlPosition[]> }>();
  const fillCache = new Map<string, { at: number; list: HlFill[] }>();
  const fundCache = new Map<string, { at: number; v: number }>();
  const approvals = new Map<string, { at: number; ok: boolean }>();

  const client = async (user: string) => new ExchangeClient({ transport, wallet: await d.signer(user) });

  function positionsOf(user: string, dex: string, fresh: boolean): Promise<HlPosition[]> {
    const key = `${user}|${dex}`;
    const c = state.get(key);
    if (c && !fresh && Date.now() - c.at < STATE_MS) return c.v;
    const v = loadHlPositions(user, dex, opts);
    state.set(key, { at: Date.now(), v });
    v.catch(() => state.delete(key));
    return v;
  }

  /** Every fill of the account since the position opened; only new ones are fetched. */
  async function fillsOf(p: PositionRow, fresh: boolean): Promise<HlFill[]> {
    const c = fillCache.get(p.id) ?? { at: 0, list: [] as HlFill[] };
    if (fresh || Date.now() - c.at >= FILLS_MS) {
      const at = Date.now();
      let from = c.list.at(-1)?.time ?? p.createdAt.getTime();
      for (;;) {
        const page = await hlInfo<HlFill[]>({ type: 'userFillsByTime', user: p.userAddress, startTime: from, aggregateByTime: false }, opts);
        const seen = new Set(c.list.map((f) => f.tid));
        const add = page.filter((f) => f.coin === p.coin && !seen.has(f.tid));
        c.list.push(...add);
        const last = page.at(-1);
        if (page.length < 2000 || !last || last.time === from) break;
        from = last.time;
      }
      c.list.sort((a, b) => a.time - b.time);
      c.at = at;
      fillCache.set(p.id, c);
    }
    return c.list;
  }

  async function fundingOf(p: PositionRow): Promise<number> {
    const c = fundCache.get(p.id);
    // Funding is paid on the hour.
    if (c && Math.floor((Date.now() - 30_000) / 3_600_000) === Math.floor((c.at - 30_000) / 3_600_000)) return c.v;
    let from = p.createdAt.getTime();
    let v = 0;
    for (;;) {
      const page = await hlInfo<{ time: number; delta: { coin: string; usdc: string } }[]>({ type: 'userFunding', user: p.userAddress, startTime: from }, opts);
      for (const f of page) if (f.delta.coin === p.coin) v += Number(f.delta.usdc);
      const last = page.at(-1);
      if (page.length < 500 || !last) break;
      from = last.time + 1;
    }
    fundCache.set(p.id, { at: Date.now(), v });
    return v;
  }

  async function approved(user: string): Promise<boolean> {
    if (!d.builder || d.builderFeeF === 0) return false;
    const c = approvals.get(user);
    if (c && Date.now() - c.at < APPROVAL_MS) return c.ok;
    const ok = (await loadBuilderApproval(user, d.builder, opts)) >= d.builderFeeF / 1e5 - 1e-12;
    approvals.set(user, { at: Date.now(), ok });
    return ok;
  }

  async function lookup(p: PositionRow, cloid: string): Promise<Fill> {
    const id = cloid.toLowerCase();
    const r = await hlInfo<{ status: string; order?: { status: string } }>({ type: 'orderStatus', user: p.userAddress, oid: cloid }, opts);
    if (r.status !== 'order') return NO_FILL;
    const list = await fillsOf(p, true);
    return sumFills(list.filter((f) => f.cloid?.toLowerCase() === id));
  }

  /** Hyperliquid indexes a fill a moment after it answers the order. */
  async function fees(p: PositionRow, cloid: string, size: number, estimate: Fill): Promise<Fill> {
    for (let n = 0; n < 4; n++) {
      await sleep(250 * (n + 1));
      try {
        const id = cloid.toLowerCase();
        const f = sumFills((await fillsOf(p, true)).filter((x) => x.cloid?.toLowerCase() === id));
        if (Math.abs(Math.abs(f.sz) - size) < 1e-9) return f;
      } catch (e) {
        log('warn', 'fill not read', { position: p.id, err: errText(e) });
      }
    }
    return estimate;
  }

  async function isResting(p: PositionRow, cloid: string): Promise<boolean> {
    const r = await hlInfo<{ status: string; order?: { status: string } }>({ type: 'orderStatus', user: p.userAddress, oid: cloid }, opts);
    return r.status === 'order' && r.order?.status === 'open';
  }

  /** Every stop of this position except `keep`: the one on record and any whose answer was lost. */
  async function cancelStops(p: PositionRow, market: Market, keep: string | null): Promise<void> {
    const ids = new Set<string>(p.stopCloid ? [p.stopCloid.toLowerCase()] : []);
    let unread: unknown = null;
    try {
      const list = await hlInfo<{ coin: string; cloid?: string | null }[]>({ type: 'frontendOpenOrders', user: p.userAddress, ...(p.dex ? { dex: p.dex } : {}) }, opts);
      for (const o of list) if (o.coin === p.coin && isStop(p.id, o.cloid ?? undefined)) ids.add((o.cloid as string).toLowerCase());
    } catch (e) {
      unread = e;
      log('warn', 'open orders not read', { position: p.id, err: errText(e) });
    }
    if (keep) ids.delete(keep.toLowerCase());
    if (ids.size > 0) {
      const c = await client(p.userAddress);
      await c.cancelByCloid({ cancels: [...ids].map((id) => ({ asset: market.asset, cloid: id as `0x${string}` })) }).catch((e: unknown) => {
        if (/never placed|already canceled|filled/i.test(errText(e))) return;
        // While a new stop is in place the rest can wait for the next pass; on a close nothing follows.
        if (!keep) throw e;
        log('warn', 'old stop not cancelled', { position: p.id, err: errText(e) });
      });
    }
    if (!keep && unread) throw unread;
  }

  async function send(p: PositionRow, order: Parameters<ExchangeClient['order']>[0]['orders'][number]) {
    const c = await client(p.userAddress);
    const body = { orders: [order], grouping: 'na' as const };
    // Protecting the budget comes before the fee: without the approval the order goes out without the code.
    if (d.builder && (await approved(p.userAddress).catch(() => false))) {
      try {
        return await c.order({ ...body, builder: { b: d.builder, f: d.builderFeeF } }, { expiresAfter: Date.now() + ORDER_LIFE_MS });
      } catch (e) {
        if (e instanceof TransportError || !/builder/i.test(errText(e))) throw e;
        approvals.delete(p.userAddress);
        log('warn', 'builder fee refused, sending without it', { position: p.id });
      }
    }
    return c.order(body, { expiresAfter: Date.now() + ORDER_LIFE_MS });
  }

  return {
    paper: false,
    lookup,

    async prepare(p, market, needUsd) {
      const a = await loadAccount(p.userAddress, p.dex, opts);
      if (a.positions.some((x) => x.coin === p.coin)) throw new Error(ERR.alreadyHeld(market.symbol));
      const gap = needUsd - a.freeUsdc;
      if (gap > a.movableUsdc) throw new Error(ERR.notEnough((Math.ceil((gap - a.movableUsdc) * 100) / 100).toFixed(2)));
      const c = await client(p.userAddress);
      if (gap > 0) {
        // Between the account's own balances: a standard account keeps USDC per dex.
        await c.agentSendAsset({ destination: p.userAddress as `0x${string}`, sourceDex: '', destinationDex: p.dex, token: usdc, amount: wire(Math.ceil(gap * 100) / 100) });
      }
      await c.updateLeverage({ asset: market.asset, isCross: false, leverage: p.leverage });
    },

    async order({ p, market, sz, mark, reduceOnly, cloid, slippage }: OrderReq) {
      const buy = sz > 0;
      const size = Math.abs(sz);
      const order = { a: market.asset, b: buy, p: wire(iocPx(mark, buy, slippage, market.szDecimals)), s: wire(size), r: reduceOnly, t: { limit: { tif: 'Ioc' as const } }, c: cloid };
      let st: unknown;
      try {
        st = (await send(p, order)).response.data.statuses[0];
      } catch (e) {
        const msg = errText(e);
        if (/could not immediately match|no liquidity/i.test(msg)) return NO_FILL;
        // The answer may be lost while the order went through.
        if (e instanceof TransportError) {
          await sleep(1500);
          return lookup(p, cloid);
        }
        throw e;
      } finally {
        state.clear();
      }
      const filled = (st as { filled?: { totalSz: string; avgPx: string } } | undefined)?.filled;
      if (!filled) return NO_FILL;
      const got = Number(filled.totalSz);
      const px = Number(filled.avgPx);
      const ntl = got * px;
      const withCode = approvals.get(p.userAddress)?.ok ?? false;
      return fees(p, cloid, got, { sz: buy ? got : -got, px, fee: ntl * takerFee(market), builderFee: withCode ? (ntl * d.builderFeeF) / 1e5 : 0 });
    },

    async setStop(p, market, px) {
      let next: `0x${string}` | null = null;
      if (px !== null && p.held !== 0) {
        next = newStopCloid(p.id);
        const buy = p.held < 0;
        const limit = roundPx(px * (buy ? 1 + STOP_SLIPPAGE : 1 - STOP_SLIPPAGE), market.szDecimals);
        try {
          await send(p, { a: market.asset, b: buy, p: wire(limit), s: wire(Math.abs(p.held)), r: true, t: { trigger: { isMarket: true, triggerPx: wire(px), tpsl: 'sl' } }, c: next });
        } catch (e) {
          // The answer may be lost while the stop went in.
          if (!(e instanceof TransportError)) throw e;
          await sleep(1500);
          if (!(await isResting(p, next))) throw e;
        }
      }
      // The new stop is in place before the others go.
      await cancelStops(p, market, next);
      return next;
    },

    async ensureMargin(p, market, target) {
      const cur = (await positionsOf(p.userAddress, p.dex, true)).find((x) => x.coin === p.coin);
      if (!cur) return 0;
      const missing = target - cur.marginUsed;
      if (missing < 0.5) return cur.marginUsed;
      const a = await loadAccount(p.userAddress, p.dex, opts);
      const c = await client(p.userAddress);
      let free = a.freeUsdc;
      if (free < missing && a.movableUsdc > 0) {
        const move = Math.floor(Math.min(missing - free, a.movableUsdc) * 100) / 100;
        if (move >= 1) {
          await c.agentSendAsset({ destination: p.userAddress as `0x${string}`, sourceDex: '', destinationDex: p.dex, token: usdc, amount: wire(move) });
          free += move;
        }
      }
      const add = Math.floor(Math.min(missing, free) * 100) / 100;
      if (add < 0.5) throw new Error('no free USDC to add as margin');
      try {
        await c.updateIsolatedMargin({ asset: market.asset, isBuy: cur.size > 0, ntli: Math.round(add * 1e6) });
      } catch (e) {
        // Lower leverage moves collateral in as well.
        const lev = Math.max(1, Math.floor((Math.abs(cur.size) * market.mark) / (cur.marginUsed + add)));
        if (lev >= cur.leverage) throw e;
        await c.updateLeverage({ asset: market.asset, isCross: false, leverage: lev });
        p.leverage = lev;
      } finally {
        state.clear();
      }
      return cur.marginUsed + add;
    },

    async actual(p, _market, fresh = false) {
      const [list, fills, funding] = await Promise.all([positionsOf(p.userAddress, p.dex, fresh), fillsOf(p, fresh), fundingOf(p)]);
      const cur = list.find((x) => x.coin === p.coin);
      return { size: cur?.size ?? 0, margin: cur?.marginUsed ?? 0, funding, ...readFills(p, fills) };
    },
  };
}
