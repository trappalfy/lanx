import type { PositionRow } from '@lanx/db';
import type { Market } from '@lanx/feeds';
import type { Executor } from '../hl/executor';
import { errText, log } from '../log';
import type { KeyedLock } from './lock';
import { updatePnl } from './position';
import type { Store } from './store';

const FIRST_MS = 15_000;
const AGAIN_MS = 45_000;
const MAX_TRIES = 8;
const AT_ONCE = 2;

interface Item {
  p: PositionRow;
  /** Action id to cloid. */
  orders: Map<number, string>;
  closed: boolean;
  tries: number;
  nextAt: number;
}

interface Deps {
  exec: Executor;
  store: Store;
  market: (coin: string) => Market | undefined;
  locks: KeyedLock;
}

/**
 * Exact fees and funding, read after the fact. An order is booked with estimated fees at once,
 * so a burst of orders never waits for Hyperliquid's list of fills.
 */
export class Settler {
  private items = new Map<string, Item>();
  private running = new Set<string>();

  constructor(private d: Deps) {}

  get size(): number {
    return this.items.size;
  }

  private item(p: PositionRow, now: number): Item {
    const x = this.items.get(p.id) ?? { p, orders: new Map(), closed: p.status === 'closed', tries: 0, nextAt: now + FIRST_MS };
    this.items.set(p.id, x);
    return x;
  }

  order(p: PositionRow, actionId: number, cloid: string, now = Date.now()): void {
    const x = this.item(p, now);
    x.orders.set(actionId, cloid);
    x.tries = 0;
  }

  closed(p: PositionRow, now = Date.now()): void {
    this.item(p, now).closed = true;
  }

  async step(now = Date.now()): Promise<void> {
    const due = [...this.items.values()].filter((x) => now >= x.nextAt && !this.running.has(x.p.id)).slice(0, Math.max(0, AT_ONCE - this.running.size));
    await Promise.all(due.map((x) => this.one(x, now)));
  }

  private async one(x: Item, now: number): Promise<void> {
    const { p } = x;
    this.running.add(p.id);
    try {
      const l = await this.d.exec.ledger(p, x.closed);
      if (!l) {
        this.items.delete(p.id);
        return;
      }
      x.tries++;
      const last = x.tries >= MAX_TRIES;
      const rows: { id: number; fee: number; builderFee: number }[] = [];
      for (const [id, cloid] of x.orders) {
        const f = l.of(cloid);
        if (f) rows.push({ id, fee: f.fee, builderFee: f.builderFee });
      }
      await this.d.locks.run(p.id, async () => {
        const m = this.d.market(p.coin);
        // Another order may have gone out while the list was on its way.
        if (!l.foreign && m && Math.abs(l.held - p.held) < 10 ** -m.szDecimals / 2) {
          p.cashUsd = l.cash;
          p.feesUsd = l.fees;
          if (x.closed) p.fundingUsd = l.funding;
          if (p.lastMark !== null) updatePnl(p, p.lastMark);
        }
        await this.d.store.fees(rows, p);
      });
      for (const r of rows) x.orders.delete(r.id);
      if (x.orders.size > 0 && last) {
        log('warn', 'fees kept as estimated', { position: p.id, orders: x.orders.size });
        await this.d.store.giveUp([...x.orders.keys()]);
        x.orders.clear();
      }
      if (x.orders.size > 0) {
        x.nextAt = now + AGAIN_MS * x.tries;
        return;
      }
      if (x.closed) {
        const m = this.d.market(p.coin);
        if (m) await this.d.exec.sweep(p, m);
        this.d.exec.forget(p.id);
      }
      this.items.delete(p.id);
    } catch (e) {
      log('warn', 'not settled yet', { position: p.id, err: errText(e) });
      x.nextAt = now + AGAIN_MS;
    } finally {
      this.running.delete(p.id);
    }
  }
}
