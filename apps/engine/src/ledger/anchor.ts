import { batches, eq, type Db } from '@lanx/db';
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, TransactionReceiptNotFoundError } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { Alert } from '../alerts';
import { errText, log } from '../log';
import { waiting } from './batcher';

export const LEDGER_ABI = parseAbi([
  'function anchor(uint256 batchId, bytes32 root, uint64 fromAction, uint64 toAction)',
  'event Anchored(uint256 indexed batchId, bytes32 root, uint64 fromAction, uint64 toAction)',
]);

const LATE_MS = 30 * 60_000;

interface AnchorOpts {
  db: Db;
  rpc: string;
  chainId: number;
  contract: `0x${string}`;
  signerKey: `0x${string}`;
  alert: Alert;
}

/** Sends the hash of each live batch to Elysium, in order. Used only when the owner set the contract and the key. */
export function makeAnchor(o: AnchorOpts): () => Promise<void> {
  const chain = defineChain({ id: o.chainId, name: 'Elysium', nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 }, rpcUrls: { default: { http: [o.rpc] } } });
  const pub = createPublicClient({ chain, transport: http(o.rpc) });
  const account = privateKeyToAccount(o.signerKey);
  const wallet = createWalletClient({ chain, transport: http(o.rpc), account });

  return async () => {
    const list = await waiting(o.db);
    for (const b of list) {
      if (Date.now() - b.createdAt.getTime() > LATE_MS) await o.alert('anchor', `batch ${b.id} is not on Elysium after 30 minutes`);
      try {
        let hash = b.txHash as `0x${string}` | null;
        if (!hash) {
          hash = await wallet.writeContract({ address: o.contract, abi: LEDGER_ABI, functionName: 'anchor', args: [BigInt(b.id), b.root as `0x${string}`, BigInt(b.fromAction), BigInt(b.toAction)] });
          // Written before waiting: a restart must not send the same batch twice.
          await o.db.update(batches).set({ txHash: hash }).where(eq(batches.id, b.id));
        }
        const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
        if (r.status !== 'success') {
          await o.db.update(batches).set({ txHash: null }).where(eq(batches.id, b.id));
          throw new Error('transaction reverted');
        }
        await o.db.update(batches).set({ anchoredAt: new Date() }).where(eq(batches.id, b.id));
        log('info', 'batch anchored', { batch: b.id, tx: hash });
      } catch (e) {
        if (e instanceof TransactionReceiptNotFoundError) await o.db.update(batches).set({ txHash: null }).where(eq(batches.id, b.id));
        log('warn', 'anchor failed', { batch: b.id, err: errText(e) });
        return;
      }
    }
  };
}
