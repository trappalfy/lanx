import type { Connection } from '@lanx/db';
import { errText, log } from './log';

/** Any fixed number; two engines on one database compete for it. */
const LOCK_ID = 7_265_841;
const WAIT_MS = 3000;

/**
 * One leader at a time. A second engine waits here as a hot standby and takes over
 * when the leader's connection closes.
 */
export async function becomeLeader(sql: Connection['sql'], lost: () => void): Promise<() => Promise<void>> {
  const c = await sql.reserve();
  for (let said = false; ; ) {
    const [r] = await c`select pg_try_advisory_lock(${LOCK_ID}) as ok`;
    if (r?.ok === true) break;
    if (!said) log('info', 'standby: another engine is the leader');
    said = true;
    await new Promise((x) => setTimeout(x, WAIT_MS));
  }
  log('info', 'leader');
  const timer = setInterval(() => {
    c`select count(*)::int as n from pg_locks where locktype = 'advisory' and objid = ${LOCK_ID} and pid = pg_backend_pid()`
      .then(([r]) => {
        if (r?.n !== 1) lost();
      })
      .catch((e: unknown) => {
        log('error', 'leader connection lost', { err: errText(e) });
        lost();
      });
  }, WAIT_MS);
  return async () => {
    clearInterval(timer);
    await c`select pg_advisory_unlock(${LOCK_ID})`.catch(() => {});
    c.release();
  };
}
