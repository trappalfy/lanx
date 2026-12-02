import { actions, and, asc, eq, inArray, isNotNull, ne, positions, sql, type ActionRow, type Db, type PositionRow } from '@lanx/db';
import type { ActionType } from '@lanx/core';

export interface NewAction {
  positionId: string;
  type: ActionType;
  markPx: number;
  target: number;
  heldBefore: number;
  heldAfter: number;
  cloid: string | null;
}

/** Everything the position logic writes. Tests use an in-memory version. */
export interface Store {
  /** Written before an order is sent, so a crash cannot lose a trade. */
  openAction(a: NewAction): Promise<number>;
  /** Fill of an action and the new state of the position, together. */
  settle(actionId: number, fill: { heldAfter: number; px: number | null; sz: number | null; fee: number; builderFee: number; feePending?: boolean }, p: PositionRow): Promise<void>;
  save(p: PositionRow): Promise<void>;
  /** Exact fees of earlier orders, and the totals of their position. */
  fees(rows: { id: number; fee: number; builderFee: number }[], p: PositionRow): Promise<void>;
  /** The estimate stays. */
  giveUp(actionIds: number[]): Promise<void>;
}

export function dbStore(db: Db): Store {
  const set = (p: PositionRow) => ({
    q: p.q, shrinks: p.shrinks, status: p.status, closeReason: p.closeReason, lossUsd: p.lossUsd, pnlUsd: p.pnlUsd, feesUsd: p.feesUsd,
    fundingUsd: p.fundingUsd, openedAt: p.openedAt, closedAt: p.closedAt, held: p.held, cashUsd: p.cashUsd, lastMark: p.lastMark,
    leverage: p.leverage, marginUsd: p.marginUsd, stopPx: p.stopPx, stopCloid: p.stopCloid, fundingAt: p.fundingAt, resyncAt: p.resyncAt, note: p.note,
  });
  return {
    async openAction(a) {
      const [r] = await db.insert(actions).values(a).returning({ id: actions.id });
      return (r as { id: number }).id;
    },
    async settle(id, f, p) {
      await db.transaction(async (tx) => {
        await tx.update(actions).set({ heldAfter: f.heldAfter, fillPx: f.px, fillSz: f.sz, feeUsd: f.fee, builderFeeUsd: f.builderFee, feePending: f.feePending ?? false }).where(eq(actions.id, id));
        await tx.update(positions).set(set(p)).where(eq(positions.id, p.id));
      });
    },
    async save(p) {
      await db.update(positions).set(set(p)).where(eq(positions.id, p.id));
    },
    async fees(rows, p) {
      await db.transaction(async (tx) => {
        for (const r of rows) await tx.update(actions).set({ feeUsd: r.fee, builderFeeUsd: r.builderFee, feePending: false }).where(eq(actions.id, r.id));
        await tx.update(positions).set(set(p)).where(eq(positions.id, p.id));
      });
    },
    async giveUp(ids) {
      if (ids.length > 0) await db.update(actions).set({ feePending: false }).where(inArray(actions.id, ids));
    },
  };
}

export async function loadOpen(db: Db, paper: boolean): Promise<PositionRow[]> {
  return db.select().from(positions).where(and(ne(positions.status, 'closed'), eq(positions.paper, paper))).orderBy(asc(positions.createdAt));
}

/** Orders that were written but never settled: the engine stopped in between. */
export async function unsettled(db: Db, positionId: string): Promise<ActionRow[]> {
  return db.select().from(actions).where(and(eq(actions.positionId, positionId), isNotNull(actions.cloid), sql`${actions.fillSz} is null`));
}

/** Orders whose exact fee was not read yet, with their positions, open or closed. */
export async function feesOwed(db: Db, paper: boolean): Promise<{ id: number; cloid: string; p: PositionRow }[]> {
  const rows = await db
    .select({ id: actions.id, cloid: actions.cloid, p: positions })
    .from(actions)
    .innerJoin(positions, eq(actions.positionId, positions.id))
    .where(and(eq(actions.feePending, true), eq(positions.paper, paper)));
  return rows.map((r) => ({ ...r, cloid: r.cloid as string }));
}
