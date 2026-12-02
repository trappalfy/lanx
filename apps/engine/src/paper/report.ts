/** Replication report of the paper run: result of each position against the value of the option it copies. `pnpm report > out.md` */
import { KINDS, payoffAtExpiry, sigmaFor, unitPrice, yearsBetween, type Kind } from '@lanx/core';
import { actions, and, asc, connect, eq, isNotNull, positions, sql, volSurfaces } from '@lanx/db';
import { loadEnv } from '../env';

const env = loadEnv();
const { db, sql: conn } = connect(env.databaseUrl, 2);
const rows = await db.select().from(positions).where(and(eq(positions.paper, true), isNotNull(positions.openedAt))).orderBy(asc(positions.createdAt));
const acts = await db
  .select({ p: actions.positionId, type: actions.type, n: sql<number>`count(*)::int`, fees: sql<number>`coalesce(sum(${actions.feeUsd} + ${actions.builderFeeUsd}), 0)::float8` })
  .from(actions)
  .innerJoin(positions, eq(actions.positionId, positions.id))
  .where(eq(positions.paper, true))
  .groupBy(actions.positionId, actions.type);
const surfaces = new Map((await db.select().from(volSurfaces)).map((r) => [r.coin, r.surface]));
const count = (id: string, type: string) => acts.find((a) => a.p === id && a.type === type)?.n ?? 0;

const now = Date.now();
const list = rows.map((p) => {
  const end = p.closedAt?.getTime() ?? now;
  const S = p.lastMark ?? p.strike;
  const left = yearsBetween(end, p.expiry.getTime());
  const surface = surfaces.get(p.coin);
  // What the option would be worth now at the volatility in force; at expiry this is the payoff.
  const sigma = (left > 0 && p.status !== 'closed' && surface && sigmaFor(surface, end, p.strike / S, p.expiry.getTime(), env.cfg)?.sigma) || p.sigmaUsed;
  const model = left > 0 ? p.qInitial * unitPrice(p.kind, { S, K: p.strike, T: left, sigma }) - p.budgetUsd : payoffAtExpiry(p.kind, p.qInitial, p.strike, p.budgetUsd, S);
  return {
    ...p,
    err: (p.pnlUsd - model) / p.budgetUsd, model: model / p.budgetUsd, pnl: p.pnlUsd / p.budgetUsd, hours: (end - (p.openedAt as Date).getTime()) / 3_600_000,
    trades: count(p.id, 'rebalance') + count(p.id, 'shrink'), stops: count(p.id, 'backstop'), shrunk: p.shrinks, tops: count(p.id, 'margin'),
  };
});
const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const sd = (a: number[]) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
const pc = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '-');
type Item = (typeof list)[number];
const line = (a: Item[]) => [
  a.length, pc(mean(a.map((x) => x.pnl))), pc(mean(a.map((x) => x.model))), pc(mean(a.map((x) => x.err))), pc(sd(a.map((x) => x.err))), pc(mean(a.map((x) => x.feesUsd / x.budgetUsd))),
  pc(mean(a.map((x) => x.fundingUsd / x.budgetUsd))), mean(a.map((x) => x.trades)).toFixed(0), a.filter((x) => x.shrunk >= 1).length, a.filter((x) => x.shrunk >= 2).length, pc(Math.max(...a.map((x) => -x.pnl))),
];
const HEAD = ['n', 'result', 'model', 'error', 'sd', 'fees', 'funding', 'trades', '70%', '90%', 'worst loss'];
function table(first: string, body: [string, Item[]][]) {
  console.log(`| ${[first, ...HEAD].join(' | ')} |\n|${'---|'.repeat(HEAD.length + 1)}`);
  for (const [n, a] of body) if (a.length) console.log(`| ${[n, ...line(a)].join(' | ')} |`);
  console.log('');
}
const closed = list.filter((x) => x.status === 'closed');
const first = list[0]?.openedAt;
console.log(`# Paper run\n\nFrom ${first?.toISOString() ?? '-'} to ${new Date(now).toISOString()}, ${first ? ((now - first.getTime()) / 3_600_000).toFixed(1) : 0} hours. ${list.length} positions, ${closed.length} closed. All numbers are shares of the budget.\n`);
console.log('## By product\n');
table('product', KINDS.map((k: Kind) => [k, list.filter((x) => x.kind === k)]));
console.log('## By market\n');
table('market', [...new Set(list.map((x) => x.coin))].sort().map((c) => [c, list.filter((x) => x.coin === c)]));
console.log('## By outcome\n');
table('outcome', ['expiry', 'floor', 'user', 'admin', 'agent_expiry', 'liquidation'].map((r) => [r, closed.filter((x) => x.closeReason === r)]));
table('still open', [['open', list.filter((x) => x.status !== 'closed')]]);
const bad = list.filter((x) => -x.pnl > 1);
console.log(`Positions past their budget: ${bad.length}${bad.length ? `, worst ${pc(Math.max(...bad.map((x) => -x.pnl)))}` : ''}.`);
await conn.end();
