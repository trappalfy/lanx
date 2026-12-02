import { canonicalize, type Json } from '@lanx/core';
import { actions, and, asc, batches, eq, inArray, isNull, positions, sql, type Db } from '@lanx/db';
import { keccak256, toBytes } from 'viem';
import { log } from '../log';

const MAX_ACTIONS = 5000;
/** An order younger than this may still be waiting for its answer. */
const IN_FLIGHT_MS = 120_000;
/** The exact fees of an order come later than its answer. */
const FEE_MS = 45 * 60_000;

export interface LedgerAction {
  id: number;
  position: string;
  user: string;
  coin: string;
  kind: string;
  strike: number;
  expiry: string;
  budget: number;
  type: string;
  ts: string;
  mark: number;
  target: number;
  heldBefore: number;
  heldAfter: number;
  cloid: string | null;
  fillPx: number | null;
  fillSz: number | null;
  fee: number;
  builderFee: number;
}

/** The exact text of a batch and its hash. Anyone can repeat this from the downloaded file. */
export function sealBatch(id: number, paper: boolean, createdAt: Date, list: LedgerAction[]): { json: string; root: `0x${string}` } {
  const json = canonicalize({
    version: 1,
    batch: id,
    mode: paper ? 'paper' : 'live',
    createdAt: createdAt.toISOString(),
    fromAction: (list[0] as LedgerAction).id,
    toAction: (list.at(-1) as LedgerAction).id,
    actions: list as unknown as Json,
  });
  return { json, root: keccak256(toBytes(json)) };
}

/** The longest settled run from the start: an order in flight waits for the next batch. */
export function settledRun<T extends { cloid: string | null; fillSz: number | null; feePending: boolean; ts: Date }>(rows: T[], now: number): T[] {
  const age = (r: T) => now - r.ts.getTime();
  const stop = rows.findIndex((r) => r.cloid !== null && ((r.fillSz === null && age(r) < IN_FLIGHT_MS) || (r.feePending && age(r) < FEE_MS)));
  return stop === -1 ? rows : rows.slice(0, stop);
}

export async function makeBatch(db: Db, paper: boolean, now = Date.now()): Promise<number | null> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ a: actions, p: positions })
      .from(actions)
      .innerJoin(positions, eq(actions.positionId, positions.id))
      .where(and(isNull(actions.batchId), eq(positions.paper, paper)))
      .orderBy(asc(actions.id))
      .limit(MAX_ACTIONS);
    const run = settledRun(rows.map((r) => ({ ...r.a, p: r.p })), now);
    if (run.length === 0) return null;
    const list: LedgerAction[] = run.map((a) => ({
      id: a.id, position: a.positionId, user: a.p.userAddress, coin: a.p.coin, kind: a.p.kind, strike: a.p.strike, expiry: a.p.expiry.toISOString(),
      budget: a.p.budgetUsd, type: a.type, ts: a.ts.toISOString(), mark: a.markPx, target: a.target, heldBefore: a.heldBefore, heldAfter: a.heldAfter,
      cloid: a.cloid, fillPx: a.fillPx, fillSz: a.fillSz, fee: a.feeUsd, builderFee: a.builderFeeUsd,
    }));
    const [seq] = (await tx.execute(sql`select nextval(pg_get_serial_sequence('batches', 'id'))::int as id`)) as unknown as { id: number }[];
    const id = (seq as { id: number }).id;
    const createdAt = new Date(now);
    const { json, root } = sealBatch(id, paper, createdAt, list);
    const first = list[0] as LedgerAction;
    const last = list.at(-1) as LedgerAction;
    await tx.insert(batches).values({ id, fromAction: first.id, toAction: last.id, count: list.length, root, json, paper, createdAt });
    for (let k = 0; k < list.length; k += 1000) await tx.update(actions).set({ batchId: id }).where(inArray(actions.id, list.slice(k, k + 1000).map((a) => a.id)));
    log('info', 'batch written', { batch: id, actions: list.length, root });
    return id;
  });
}

/** Live batches that are not on Elysium yet, oldest first. */
export function waiting(db: Db) {
  return db
    .select({ id: batches.id, root: batches.root, fromAction: batches.fromAction, toAction: batches.toAction, txHash: batches.txHash, createdAt: batches.createdAt })
    .from(batches)
    .where(and(isNull(batches.anchoredAt), eq(batches.paper, false)))
    .orderBy(asc(batches.id))
    .limit(20);
}
