import { connect } from '@lanx/db';
import { migrate } from '@lanx/db/migrate';
import { loadBuilderApproval } from '@lanx/feeds';
import { makeAlerts } from './alerts';
import { loadEnv } from './env';
import { Watchdog } from './health';
import { Feed } from './hl/feed';
import { Limiter } from './hl/limiter';
import { liveExecutor } from './hl/live';
import { paperExecutor } from './hl/paper';
import { Agents, dbAgents } from './keys/agents';
import { Vault } from './keys/vault';
import { becomeLeader } from './leader';
import { makeAnchor } from './ledger/anchor';
import { makeBatch } from './ledger/batcher';
import { errText, log } from './log';
import { makeMayOpen } from './loop/access';
import { Engine } from './loop/engine';
import { dbStore } from './loop/store';
import { VolService } from './vol/service';

const env = loadEnv();
const alert = makeAlerts(env.alertWebhook);
const { db, sql } = connect(env.databaseUrl, 10);
const limiter = new Limiter(env.hlWeight);
const hl = { now: { baseUrl: env.hlApi, meter: limiter.at('now') }, user: { baseUrl: env.hlApi, meter: limiter.at('user') }, later: { baseUrl: env.hlApi, meter: limiter.at('later') } };

let quitting = false;
const cleanup: (() => Promise<void> | void)[] = [];
async function quit(code: number, why: string): Promise<void> {
  if (quitting) return;
  quitting = true;
  log('info', 'stopping', { why });
  for (const f of cleanup.reverse()) await f();
  await sql.end({ timeout: 5 });
  process.exit(code);
}
process.on('SIGINT', () => void quit(0, 'SIGINT'));
process.on('SIGTERM', () => void quit(0, 'SIGTERM'));
process.on('unhandledRejection', (e) => log('error', 'unhandled rejection', { err: errText(e) }));

await migrate(db);
cleanup.push(await becomeLeader(sql, () => void quit(1, 'leadership lost')));

const feed = new Feed(env.hlWs, hl);
await feed.start();
cleanup.push(() => feed.stop());

const vol = new VolService(db, feed, env.cfg, { hl: hl.user, hlLater: hl.later, derive: env.deriveApi });
cleanup.push(() => vol.stop());

let engine: Engine | null = null;
const vault = env.encKey ? new Vault(env.encKey, env.encKeyVersion, env.oldEncKeys) : null;
const agents = vault ? new Agents(dbAgents(db), vault, env.cfg, hl.user, alert, (u) => engine?.hasOpen(u) ?? false, hl.later) : null;
const live = env.mode === 'live';

const exec =
  live && agents
    ? liveExecutor({ apiUrl: env.hlApi, network: env.network, cfg: env.cfg, builder: env.builder, builderFeeF: env.builderFeeF, signer: (u) => agents.signer(u), limiter, keyRefused: (u) => agents.suspect(u) })
    : paperExecutor(env.cfg.lanxFee);

/** A process that runs but no longer works is ended, and the host starts it again. */
const watchdog = new Watchdog(90_000, () => {
  log('error', 'nothing has moved for 90 seconds');
  setTimeout(() => process.exit(1), 5000);
  void alert('watchdog', 'the engine stopped responding and is being restarted').finally(() => process.exit(1));
});

engine = new Engine({
  env, db, feed, vol, exec, alert, limiter, alive: () => watchdog.alive(),
  store: dbStore(db),
  keyValidUntil: (u) => (live && agents ? agents.validUntil(u) : null),
  mayOpen: makeMayOpen({
    live,
    allow: env.allow,
    keyWorks: async (u) => agents !== null && (await agents.ensure(u)),
    feeApproved: async (u) => env.builderFeeF === 0 || (env.builder !== null && (await loadBuilderApproval(u, env.builder, hl.user)) >= env.builderFeeF / 1e5 - 1e-12),
  }),
});

if (agents) {
  await agents.step();
  const t = setInterval(() => void agents.step().catch((e) => log('error', 'key worker failed', { err: errText(e) })), 3000);
  cleanup.push(() => clearInterval(t));
}

void vol.run(() => (engine as Engine).coins()).catch((e) => log('error', 'volatility loop ended', { err: errText(e) }));
await engine.start();
cleanup.push(() => (engine as Engine).stop());
watchdog.start();
cleanup.push(() => watchdog.stop());
await alert('started', `started, ${env.mode}, ${engine.book.size} open`);

const anchor =
  live && env.ledgerContract && env.ledgerSignerKey && env.elysiumRpc
    ? makeAnchor({ db, rpc: env.elysiumRpc, chainId: env.elysiumChainId, contract: env.ledgerContract, signerKey: env.ledgerSignerKey, alert })
    : null;
let batching = false;
async function ledger(): Promise<void> {
  if (batching) return;
  batching = true;
  try {
    while ((await makeBatch(db, !live)) !== null);
    if (anchor) await anchor();
  } catch (e) {
    log('error', 'ledger failed', { err: errText(e) });
  } finally {
    batching = false;
  }
}
const lt = setInterval(() => void ledger(), env.ledgerIntervalMin * 60_000);
cleanup.push(() => clearInterval(lt));
