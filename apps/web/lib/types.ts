/** Shapes the API routes return to the browser. */
import type { ActionType, CloseReason, Kind, PositionStatus, VolSource } from '@lanx/core';

export interface EngineStatusView {
  state: 'live' | 'paper' | 'paused' | 'offline';
  mode: 'live' | 'paper';
  heartbeatAt: string | null;
  openPositions: number;
}

export interface BatchView {
  id: number;
  fromAction: number;
  toAction: number;
  actions: number;
  root: string;
  createdAt: string;
  txHash: string | null;
  anchoredAt: string | null;
  paper: boolean;
}

export interface LedgerSummary {
  batches: BatchView[];
  totals: { opened: number; volumeUsd: number; openBudgetUsd: number; actions: number };
  contract: string | null;
  chainId: number;
}

export interface PositionView {
  id: string;
  coin: string;
  dex: string;
  kind: Kind;
  strike: number;
  expiry: string;
  budgetUsd: number;
  q: number;
  qInitial: number;
  sigmaUsed: number;
  volSource: VolSource;
  shrinks: number;
  status: PositionStatus;
  closeReason: CloseReason | null;
  lossUsd: number;
  pnlUsd: number;
  feesUsd: number;
  fundingUsd: number;
  openedAt: string | null;
  closedAt: string | null;
  paper: boolean;
}

export interface ActionView {
  id: number;
  type: ActionType;
  ts: string;
  markPx: number;
  heldBefore: number;
  heldAfter: number;
  fillPx: number | null;
  feeUsd: number;
  batchId: number | null;
}

export interface OnboardingView {
  agent: { status: string; address: string | null; name: string | null; validUntil: string | null } | null;
  builder: string | null;
  /** Fraction, 0.0005 for 0.05%. */
  fee: number;
  paper: boolean;
}

export interface IntentView {
  id: string;
  status: 'new' | 'done' | 'rejected';
  error: string | null;
  positionId: string | null;
}
