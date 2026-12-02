import { ExchangeClient, HttpRequestError, HttpTransport, TransportError } from '@nktkas/hyperliquid';
import { ERR, iocPx, roundPx, USDC_TOKEN, wire, type CoreConfig, type HlNetwork } from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import { hlInfo, loadAccount, loadAccountMode, loadBuilderApproval, loadHlPositions, type AccountMode, type FetchOpts, type HlAccount, type HlPosition, type Market } from '@lanx/feeds';
import type { LocalAccount } from 'viem/accounts';
import { errText, log } from '../log';
import { isOurs, isStop, newStopCloid, spread, takerFee, type Actual, type Depth, type Executor, type Fill, type OrderReq } from './executor';
import type { Limiter, Priority } from './limiter';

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
  limiter?: Limiter;
  /** Hyperliquid does not know the key of this account any more. */
  keyRefused?: (user: string) => void;
}

const STATE_MS = 4000;
/** A changed size shows up in the account state; this catches trades by hand that net to zero. */
const FILLS_MS = 60 * 60_000;
const MODE_MS = 10 * 60_000;
/** A refused code is noticed on the order itself, so a good answer is good for long. */
const APPROVED_MS = 6 * 3_600_000;
const NOT_APPROVED_MS = 60_000;
const STOP_SLIPPAGE = 0.1;
/** Hyperliquid drops an order that reaches it later than this. */
const ORDER_LIFE_MS = 10_000;
/** A fill is listed a moment after the order says it filled. */
const LISTED_MS = 1000;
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
  const ask = (p: Priority): FetchOpts => ({ baseUrl: d.apiUrl, ...(d.limiter ? { meter: d.limiter.at(p) } : {}) });
  const [now, soon, user, later] = [ask('now'), ask('soon'), ask('user'), ask('later')];
  const transport = new HttpTransport({ apiUrl: d.apiUrl, isTestnet: d.network === 'Testnet', timeout: 8000 });
  const usdc = USDC_TOKEN[d.network];
  const state = new Map<string, { at: number; v: Promise<HlPosition[]> }>();
  const fillCache = new Map<string, { at: number; list: HlFill[] }>();
  const fundCache = new Map<string, { at: number; v: number }>();
  const started = Date.now();
  const loading = new Set<string>();
  const modes = new Map<string, { at: number; v: Promise<AccountMode> }>();
  const approvals = new Map<string, { at: number; ok: boolean }>();
  /** Positions with no unknown stops on the exchange. */
  const swept = new Set<string>();
  /** The newest stop of a position, known before its answer. */
  const current = new Map<string, string>();

  /** One signed action, counted like every other request. */
  async function act<T>(account: string, p: Priority, f: (c: ExchangeClient) => Promise<T>): Promise<T> {
    await d.limiter?.take(1, p);
    try {
      return await f(new ExchangeClient({ transport, wallet: await d.signer(account) }));
    } catch (e) {
      if (e instanceof HttpRequestError && e.response?.status === 429) d.limiter?.refused();
      if (!(e instanceof TransportError) && /api wallet .*does not exist/i.test(errText(e))) d.keyRefused?.(account);
      throw e;
    }
  }

  const stateKey = (p: Pick<PositionRow, 'userAddress' | 'dex'>) => `${p.userAddress}|${p.dex}`;

  function positionsOf(p: PositionRow, fresh: boolean): Promise<HlPosition[]> {
    const key = stateKey(p);
    const c = state.get(key);
    if (c && !fresh && Date.now() - c.at < STATE_MS) return c.v;
    const v = loadHlPositions(p.userAddress, p.dex, fresh ? now : soon);
    state.set(key, { at: Date.now(), v });
    v.catch(() => state.delete(key));
    return v;
  }

  async function accountOf(p: PositionRow, o: FetchOpts): Promise<HlAccount> {
    const c = modes.get(p.userAddress);
    const v = c && Date.now() - c.at < MODE_MS ? c.v : loadAccountMode(p.userAddress, o);
    if (v !== c?.v) {
      modes.set(p.userAddress, { at: Date.now(), v });
      v.catch(() => modes.delete(p.userAddress));
    }
    return loadAccount(p.userAddress, p.dex, o, await v);
  }

  /** Every fill of the account since the position opened; only new ones are fetched. */
  async function loadFills(p: PositionRow, o: FetchOpts): Promise<HlFill[]> {
    const c = fillCache.get(p.id) ?? { at: started - spread(p.id, FILLS_MS), list: [] as HlFill[] };
    fillCache.set(p.id, c);
    const at = Date.now();
    let from = c.list.at(-1)?.time ?? p.createdAt.getTime();
    for (;;) {
      const page = await hlInfo<HlFill[]>({ type: 'userFillsByTime', user: p.userAddress, startTime: from, aggregateByTime: false }, o);
      const seen = new Set(c.list.map((f) => f.tid));
      c.list.push(...page.filter((f) => f.coin === p.coin && !seen.has(f.tid)));
      const last = page.at(-1);
      if (page.length < 2000 || !last || last.time === from) break;
      from = last.time;
    }
    c.list.sort((a, b) => a.time - b.time);
    c.at = at;
    return c.list;
  }

  async function loadFunding(p: PositionRow, o: FetchOpts): Promise<number> {
    const at = Date.now();
    let from = p.createdAt.getTime();
    let v = 0;
    for (;;) {
      const page = await hlInfo<{ time: number; delta: { coin: string; usdc: string } }[]>({ type: 'userFunding', user: p.userAddress, startTime: from }, o);
      for (const f of page) if (f.delta.coin === p.coin) v += Number(f.delta.usdc);
      const last = page.at(-1);
      if (page.length < 500 || !last) break;
      from = last.time + 1;
    }
    fundCache.set(p.id, { at, v });
    return v;
  }

  /** Funding is paid on the hour; each position looks a little later than the one before. */
  function fundingDue(p: PositionRow): boolean {
    const c = fundCache.get(p.id);
    const hour = (t: number) => Math.floor((t - 30_000 - spread(p.id, 30 * 60_000)) / 3_600_000);
    return hour(Date.now()) !== hour(c?.at ?? started);
  }

  /** After a restart the lists are filled over the hour; a size that does not match reads them at once. */
  const fillsDue = (p: PositionRow) => Date.now() - (fillCache.get(p.id)?.at ?? started - spread(p.id, FILLS_MS)) >= FILLS_MS;

  /** Work that nobody waits for, one at a time per position. */
  function behind(key: string, f: () => Promise<unknown>): void {
    if (loading.has(key)) return;
    loading.add(key);
    f()
      .catch((e: unknown) => log('warn', 'not read in the background', { key, err: errText(e) }))
      .finally(() => loading.delete(key));
  }

  async function approved(account: string): Promise<boolean> {
    if (!d.builder || d.builderFeeF === 0) return false;
    const c = approvals.get(account);
    if (c && Date.now() - c.at < (c.ok ? APPROVED_MS : NOT_APPROVED_MS)) return c.ok;
    const ok = (await loadBuilderApproval(account, d.builder, now)) >= d.builderFeeF / 1e5 - 1e-12;
    approvals.set(account, { at: Date.now(), ok });
    return ok;
  }

  async function lookup(p: PositionRow, cloid: string): Promise<Fill> {
    const id = cloid.toLowerCase();
    const r = await hlInfo<{ status: string; order?: { status: string } }>({ type: 'orderStatus', user: p.userAddress, oid: cloid }, now);
    if (r.status !== 'order') return NO_FILL;
    for (let n = 0; n < 3; n++) {
      const f = sumFills((await loadFills(p, now)).filter((x) => x.cloid?.toLowerCase() === id));
      if (f.sz !== 0 || r.order?.status !== 'filled') return f;
      await sleep(LISTED_MS);
    }
    throw new Error('the order filled, but the fill is not listed yet');
  }

  async function isResting(p: PositionRow, cloid: string): Promise<boolean> {
    const r = await hlInfo<{ status: string; order?: { status: string } }>({ type: 'orderStatus', user: p.userAddress, oid: cloid }, now);
    return r.status === 'order' && r.order?.status === 'open';
  }

  async function stopsOn(p: PositionRow, o: FetchOpts): Promise<string[]> {
    const list = await hlInfo<{ coin: string; cloid?: string | null }[]>({ type: 'frontendOpenOrders', user: p.userAddress, ...(p.dex ? { dex: p.dex } : {}) }, o);
    return list.filter((x) => x.coin === p.coin && isStop(p.id, x.cloid ?? undefined)).map((x) => (x.cloid as string).toLowerCase());
  }

  async function cancel(p: PositionRow, market: Market, ids: string[], pr: Priority): Promise<void> {
    if (ids.length === 0) return;
    await act(p.userAddress, pr, (c) => c.cancelByCloid({ cancels: ids.map((id) => ({ asset: market.asset, cloid: id as `0x${string}` })) })).catch((e: unknown) => {
      if (!/never placed|already canceled|filled/i.test(errText(e))) throw e;
    });
  }

  /** The stop on record, and any whose answer was lost, except `keep`. */
  async function cancelStops(p: PositionRow, market: Market, keep: string | null): Promise<void> {
    const ids = new Set<string>(p.stopCloid ? [p.stopCloid.toLowerCase()] : []);
    let unread: unknown = null;
    if (!swept.has(p.id)) {
      const strays = async (o: FetchOpts) => {
        const list = await stopsOn(p, o);
        swept.add(p.id);
        return list;
      };
      // While a stop is in place nobody waits for the search; a close with none on record does.
      if (keep) behind(`strays:${p.id}`, async () => cancel(p, market, (await strays(later)).filter((id) => id !== current.get(p.id) && id !== p.stopCloid?.toLowerCase()), 'later'));
      else if (ids.size === 0)
        await strays(now).then(
          (list) => list.forEach((id) => ids.add(id)),
          (e: unknown) => {
            unread = e;
            log('warn', 'open orders not read', { position: p.id, err: errText(e) });
          },
        );
    }
    if (keep) ids.delete(keep.toLowerCase());
    await cancel(p, market, [...ids], 'now').catch((e: unknown) => {
      // While a new stop is in place the rest can wait for the next pass; on a close nothing follows.
      if (!keep) throw e;
      swept.delete(p.id);
      log('warn', 'old stop not cancelled', { position: p.id, err: errText(e) });
    });
    if (!keep && unread) throw unread;
  }

  async function send(p: PositionRow, order: Parameters<ExchangeClient['order']>[0]['orders'][number]) {
    const body = { orders: [order], grouping: 'na' as const };
    // Protecting the budget comes before the fee: without the approval the order goes out without the code.
    if (d.builder && (await approved(p.userAddress).catch(() => false))) {
      try {
        const builder = { b: d.builder, f: d.builderFeeF };
        return await act(p.userAddress, 'now', (c) => c.order({ ...body, builder }, { expiresAfter: Date.now() + ORDER_LIFE_MS }));
      } catch (e) {
        if (e instanceof TransportError || !/builder/i.test(errText(e))) throw e;
        approvals.delete(p.userAddress);
        log('warn', 'builder fee refused, sending without it', { position: p.id });
      }
    }
    return act(p.userAddress, 'now', (c) => c.order(body, { expiresAfter: Date.now() + ORDER_LIFE_MS }));
  }

  return {
    paper: false,
    lookup,

    async prepare(p, market, needUsd) {
      const a = await accountOf(p, user);
      if (a.positions.some((x) => x.coin === p.coin)) throw new Error(ERR.alreadyHeld(market.symbol));
      const gap = needUsd - a.freeUsdc;
      if (gap > a.movableUsdc) throw new Error(ERR.notEnough((Math.ceil((gap - a.movableUsdc) * 100) / 100).toFixed(2)));
      if (gap > 0) {
        // Between the account's own balances: a standard account keeps USDC per dex.
        await act(p.userAddress, 'user', (c) => c.agentSendAsset({ destination: p.userAddress as `0x${string}`, sourceDex: '', destinationDex: p.dex, token: usdc, amount: wire(Math.ceil(gap * 100) / 100) }));
      }
      await act(p.userAddress, 'user', (c) => c.updateLeverage({ asset: market.asset, isCross: false, leverage: p.leverage }));
      // A position that starts here has no stop, no fills and no funding yet.
      swept.add(p.id);
      fillCache.set(p.id, { at: Date.now(), list: [] });
      fundCache.set(p.id, { at: Date.now(), v: 0 });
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
          const f = await lookup(p, cloid);
          return f.sz === 0 ? { ...f, unsure: true } : f;
        }
        throw e;
      } finally {
        state.delete(stateKey(p));
      }
      const filled = (st as { filled?: { totalSz: string; avgPx: string } } | undefined)?.filled;
      if (!filled) return NO_FILL;
      const got = Number(filled.totalSz);
      const px = Number(filled.avgPx);
      const ntl = got * px;
      const withCode = approvals.get(p.userAddress)?.ok ?? false;
      return { sz: buy ? got : -got, px, fee: ntl * takerFee(market), builderFee: withCode ? (ntl * d.builderFeeF) / 1e5 : 0, estimated: true };
    },

    async setStop(p, market, px) {
      let next: `0x${string}` | null = null;
      if (px !== null && p.held !== 0) {
        next = newStopCloid(p.id);
        current.set(p.id, next.toLowerCase());
        const buy = p.held < 0;
        const limit = roundPx(px * (buy ? 1 + STOP_SLIPPAGE : 1 - STOP_SLIPPAGE), market.szDecimals);
        try {
          await send(p, { a: market.asset, b: buy, p: wire(limit), s: wire(Math.abs(p.held)), r: true, t: { trigger: { isMarket: true, triggerPx: wire(px), tpsl: 'sl' } }, c: next });
        } catch (e) {
          // The answer may be lost while the stop went in.
          if (!(e instanceof TransportError)) throw e;
          swept.delete(p.id);
          await sleep(1500);
          if (!(await isResting(p, next))) throw e;
        }
      }
      // The new stop is in place before the others go.
      await cancelStops(p, market, next);
      return next;
    },

    async ensureMargin(p, market, target, known) {
      const read = async () => (await positionsOf(p, true)).find((x) => x.coin === p.coin);
      const give = async (have: number, usd: number, isBuy: boolean) => {
        try {
          await act(p.userAddress, 'now', (c) => c.updateIsolatedMargin({ asset: market.asset, isBuy, ntli: Math.round(usd * 1e6) }));
          return { margin: have + usd, added: usd };
        } finally {
          state.delete(stateKey(p));
        }
      };
      let cur = known === undefined ? await read() : undefined;
      if (known === undefined && !cur) return { margin: 0, added: 0 };
      const have = known ?? (cur as HlPosition).marginUsed;
      if (target - have < 0.5) return { margin: have, added: 0 };
      // Most accounts have it. The balances, which cost far more, are read only when Hyperliquid says no.
      const first = await give(have, Math.floor((target - have) * 100) / 100, (cur?.size ?? p.held) > 0).catch((e: unknown) => {
        if (e instanceof TransportError) throw e;
        return null;
      });
      if (first) return first;
      cur ??= await read();
      if (!cur) return { margin: 0, added: 0 };
      const missing = target - cur.marginUsed;
      if (missing < 0.5) return { margin: cur.marginUsed, added: 0 };
      const a = await accountOf(p, soon);
      let free = a.freeUsdc;
      if (free < missing && a.movableUsdc > 0) {
        const move = Math.floor(Math.min(missing - free, a.movableUsdc) * 100) / 100;
        if (move >= 1) {
          await act(p.userAddress, 'now', (c) => c.agentSendAsset({ destination: p.userAddress as `0x${string}`, sourceDex: '', destinationDex: p.dex, token: usdc, amount: wire(move) }));
          free += move;
        }
      }
      const add = Math.floor(Math.min(missing, free) * 100) / 100;
      if (add < 0.5) throw new Error('no free USDC to add as margin');
      try {
        return await give(cur.marginUsed, add, cur.size > 0);
      } catch (e) {
        // Lower leverage moves collateral in as well.
        const lev = Math.max(1, Math.floor((Math.abs(cur.size) * market.mark) / (cur.marginUsed + add)));
        if (lev >= cur.leverage) throw e;
        await act(p.userAddress, 'now', (c) => c.updateLeverage({ asset: market.asset, isCross: false, leverage: lev }));
        p.leverage = lev;
      } finally {
        state.delete(stateKey(p));
      }
      return { margin: cur.marginUsed + add, added: add };
    },

    async actual(p, _market, depth: Depth = 'cached') {
      if (depth === 'cached') {
        if (fillsDue(p)) behind(`fills:${p.id}`, () => loadFills(p, later));
        if (fundingDue(p)) behind(`funding:${p.id}`, () => loadFunding(p, later));
      }
      const [list, fills, funding] = await Promise.all([
        positionsOf(p, depth !== 'cached'),
        depth === 'all' ? loadFills(p, now) : (fillCache.get(p.id)?.list ?? []),
        depth === 'all' && !fundCache.has(p.id) ? loadFunding(p, now) : (fundCache.get(p.id)?.v ?? p.fundingUsd),
      ]);
      const cur = list.find((x) => x.coin === p.coin);
      return { size: cur?.size ?? 0, margin: cur?.marginUsed ?? 0, funding, ...readFills(p, fills) };
    },

    async ledger(p, withFunding = false) {
      const end = p.closedAt?.getTime();
      // What came after the close is another position.
      const list = (await loadFills(p, later)).filter((f) => end === undefined || f.time <= end + 5000 || isOurs(p.id, f.cloid));
      const funding = withFunding ? await loadFunding(p, later) : (fundCache.get(p.id)?.v ?? p.fundingUsd);
      const { ledger, foreign } = readFills(p, list);
      return {
        ...ledger,
        funding,
        foreign,
        of(cloid) {
          const own = list.filter((f) => f.cloid?.toLowerCase() === cloid.toLowerCase());
          return own.length > 0 ? sumFills(own) : null;
        },
      };
    },

    async sweep(p, market) {
      await cancel(p, market, await stopsOn(p, later), 'later');
    },

    forget(id) {
      fillCache.delete(id);
      fundCache.delete(id);
      swept.delete(id);
      current.delete(id);
    },
  };
}
