import { sql } from 'drizzle-orm';
import {
  bigint, bigserial, boolean, customType, index, integer, jsonb, numeric, pgTable, primaryKey, serial, smallint, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';
import type { ActionType, CloseReason, IntentAction, Kind, PositionStatus, VolSource, VolSurface } from '@lanx/core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const num = (name: string) => numeric(name, { mode: 'number' });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = pgTable('users', {
  address: text('address').primaryKey(),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
});

export type AgentStatus = 'requested' | 'pending' | 'active' | 'expiring' | 'revoked' | 'expired';

export const agents = pgTable(
  'agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userAddress: text('user_address').notNull(),
    agentAddress: text('agent_address'),
    /** AES-256-GCM: iv, tag and ciphertext. Never leaves the engine. */
    encPrivateKey: bytea('enc_private_key'),
    keyVersion: integer('key_version'),
    name: text('name'),
    validUntil: ts('valid_until'),
    status: text('status').$type<AgentStatus>().notNull().default('requested'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('agents_user').on(t.userAddress), uniqueIndex('agents_open_request').on(t.userAddress).where(sql`status in ('requested','pending')`)],
);

export const positions = pgTable(
  'positions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userAddress: text('user_address').notNull(),
    coin: text('coin').notNull(),
    dex: text('dex').notNull(),
    kind: text('kind').$type<Kind>().notNull(),
    strike: num('strike').notNull(),
    expiry: ts('expiry').notNull(),
    budgetUsd: num('budget_usd').notNull(),
    q: num('q').notNull(),
    qInitial: num('q_initial').notNull(),
    sigmaUsed: num('sigma_used').notNull(),
    volSource: text('vol_source').$type<VolSource>().notNull(),
    shrinks: smallint('shrinks').notNull().default(0),
    status: text('status').$type<PositionStatus>().notNull().default('opening'),
    closeReason: text('close_reason').$type<CloseReason>(),
    lossUsd: num('loss_usd').notNull().default(0),
    pnlUsd: num('pnl_usd').notNull().default(0),
    feesUsd: num('fees_usd').notNull().default(0),
    fundingUsd: num('funding_usd').notNull().default(0),
    intentSig: text('intent_sig'),
    intentNonce: text('intent_nonce'),
    openedAt: ts('opened_at'),
    closedAt: ts('closed_at'),

    /** Perp accounting. `cash` is the sum of -size * fill price, so PnL = cash + held * mark - fees + funding. */
    held: num('held').notNull().default(0),
    cashUsd: num('cash_usd').notNull().default(0),
    lastMark: num('last_mark'),
    leverage: integer('leverage').notNull().default(1),
    marginUsd: num('margin_usd').notNull().default(0),
    stopPx: num('stop_px'),
    stopCloid: text('stop_cloid'),
    /** Hour of the last accounted funding payment, unix ms. */
    fundingAt: bigint('funding_at', { mode: 'number' }).notNull().default(0),
    paper: boolean('paper').notNull().default(true),
    /** Trades outside Lanx up to this moment were accepted by the owner. */
    resyncAt: ts('resync_at'),
    note: text('note'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('positions_user').on(t.userAddress, t.status),
    // One Lanx position per market on an account.
    uniqueIndex('positions_one_open').on(t.userAddress, t.coin, t.paper).where(sql`status <> 'closed'`),
  ],
);

export const batches = pgTable('batches', {
  id: serial('id').primaryKey(),
  fromAction: bigint('from_action', { mode: 'number' }).notNull(),
  toAction: bigint('to_action', { mode: 'number' }).notNull(),
  count: integer('count').notNull(),
  root: text('root').notNull(),
  json: text('json').notNull(),
  paper: boolean('paper').notNull(),
  txHash: text('tx_hash'),
  createdAt: ts('created_at').notNull().defaultNow(),
  anchoredAt: ts('anchored_at'),
});

export const actions = pgTable(
  'actions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    positionId: uuid('position_id').notNull().references(() => positions.id),
    type: text('type').$type<ActionType>().notNull(),
    ts: ts('ts').notNull().defaultNow(),
    markPx: num('mark_px').notNull(),
    target: num('target').notNull(),
    heldBefore: num('held_before').notNull(),
    heldAfter: num('held_after').notNull(),
    cloid: text('cloid'),
    fillPx: num('fill_px'),
    fillSz: num('fill_sz'),
    feeUsd: num('fee_usd').notNull().default(0),
    builderFeeUsd: num('builder_fee_usd').notNull().default(0),
    /** The fees are an estimate until Hyperliquid's list of fills is read. */
    feePending: boolean('fee_pending').notNull().default(false),
    batchId: integer('batch_id').references(() => batches.id),
  },
  (t) => [index('actions_position').on(t.positionId), index('actions_unbatched').on(t.id).where(sql`batch_id is null`), uniqueIndex('actions_cloid').on(t.cloid)],
);

export const volMarks = pgTable(
  'vol_marks',
  {
    coin: text('coin').notNull(),
    ts: ts('ts').notNull(),
    sigma: num('sigma').notNull(),
    source: text('source').$type<VolSource>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.coin, t.ts] })],
);

/** Published by the engine so the ticket prices with exactly what the engine will use. */
export const volSurfaces = pgTable('vol_surfaces', {
  coin: text('coin').primaryKey(),
  surface: jsonb('surface').$type<VolSurface>().notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export type IntentStatus = 'new' | 'done' | 'rejected';

export const intents = pgTable(
  'intents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userAddress: text('user_address').notNull(),
    action: text('action').$type<IntentAction>().notNull(),
    coin: text('coin').notNull(),
    payload: jsonb('payload').notNull(),
    chainId: integer('chain_id').notNull(),
    signature: text('signature').notNull(),
    nonce: text('nonce').notNull(),
    status: text('status').$type<IntentStatus>().notNull().default('new'),
    error: text('error'),
    positionId: uuid('position_id'),
    createdAt: ts('created_at').notNull().defaultNow(),
    doneAt: ts('done_at'),
  },
  (t) => [uniqueIndex('intents_nonce').on(t.userAddress, t.nonce), index('intents_new').on(t.createdAt).where(sql`status = 'new'`)],
);

/** Heartbeat, mode and admin commands. */
export const engineState = pgTable('engine_state', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export type PositionRow = typeof positions.$inferSelect;
export type ActionRow = typeof actions.$inferSelect;
export type AgentRow = typeof agents.$inferSelect;
export type BatchRow = typeof batches.$inferSelect;
export type IntentRow = typeof intents.$inferSelect;
