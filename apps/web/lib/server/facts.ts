import 'server-only';
import { fmtPct } from '@/lib/format';
import { serverConfig } from './data';

/** What the pages say about money and proofs, read from the settings the engine runs with. */
export const facts = {
  minBudget: serverConfig.minBudgetUsd,
  /** Null while Lanx takes none. */
  fee: serverConfig.lanxFee > 0 ? fmtPct(serverConfig.lanxFee, 2, false) : null,
  /** The ledger contract is deployed and set. */
  anchored: !!process.env.LEDGER_CONTRACT,
};
