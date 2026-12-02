/**
 * Operator commands. They write to the database; the running engine picks them up in five seconds.
 *
 *   pnpm admin status | pause | resume | close-all | cancel-close-all | rotate-keys
 */
import { agents, connect, desc, engineState, eq, isNotNull, ne, positions } from '@lanx/db';
import { loadEnv } from './env';
import { Vault } from './keys/vault';

const cmd = process.argv[2];
const env = loadEnv();
const { db, sql } = connect(env.databaseUrl, 2);

async function set(key: string, on: boolean): Promise<void> {
  const value = { on, at: Date.now() };
  await db.insert(engineState).values({ key, value }).onConflictDoUpdate({ target: engineState.key, set: { value, updatedAt: new Date() } });
}

switch (cmd) {
  case 'status': {
    for (const r of await db.select().from(engineState)) if (r.key !== 'markets') console.log(r.key, JSON.stringify(r.value));
    const rows = await db.select().from(positions).where(ne(positions.status, 'closed')).orderBy(desc(positions.createdAt));
    for (const p of rows) console.log(`${p.id} ${p.paper ? 'paper' : 'live'} ${p.coin} ${p.kind} ${p.status} budget ${p.budgetUsd} pnl ${p.pnlUsd.toFixed(2)} held ${p.held}${p.note ? ` (${p.note})` : ''}`);
    break;
  }
  case 'pause':
  case 'resume':
    await set('pause', cmd === 'pause');
    console.log(cmd === 'pause' ? 'New positions are paused.' : 'New positions are allowed.');
    break;
  case 'close-all':
    if (process.argv[3] !== '--yes') {
      console.log('This closes every open position of every user. Run: pnpm admin close-all --yes');
      break;
    }
    await set('closeAll', true);
    console.log('Closing everything. New positions stay refused until cancel-close-all.');
    break;
  case 'cancel-close-all':
    await set('closeAll', false);
    console.log('Done.');
    break;
  case 'rotate-keys': {
    if (!env.encKey) throw new Error('AGENT_KEY_ENC_KEY is not set');
    const vault = new Vault(env.encKey, env.encKeyVersion, env.oldEncKeys);
    let n = 0;
    for (const r of await db.select().from(agents).where(isNotNull(agents.encPrivateKey))) {
      if (!r.encPrivateKey || !r.agentAddress || r.keyVersion === null || r.keyVersion === env.encKeyVersion) continue;
      const aad = Vault.aad(r.userAddress, r.agentAddress);
      const { blob, version } = vault.seal(vault.open(r.encPrivateKey, r.keyVersion, aad), aad);
      await db.update(agents).set({ encPrivateKey: blob, keyVersion: version }).where(eq(agents.id, r.id));
      n++;
    }
    console.log(`${n} keys sealed with version ${env.encKeyVersion}`);
    break;
  }
  default:
    console.log('usage: pnpm admin status | pause | resume | close-all --yes | cancel-close-all | rotate-keys');
}
await sql.end();
