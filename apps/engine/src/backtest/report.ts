/** Aggregates the backtest rows into markdown tables. `pnpm backtest:report > out.md` */
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG, KINDS, sizeCapFor, type Kind } from '@lanx/core';
import { BT_MARKETS, DATA_DIR } from './markets';

interface Row {
  kind: Kind; tenor: number; m: number; cushion: number; src: string; budget: number; capped: boolean;
  sizeX: number; sigma: number; rvLife: number;
  pnl: number; ideal: number; gross: number; costs: number; funding: number; worst: number;
  floor: boolean; s70: boolean; s90: boolean; trades: number; ended: number; market: string;
}

const TAG = process.env.BT_TAG ? `.${process.env.BT_TAG}` : '';
const names = Object.keys(BT_MARKETS);
const rows: Row[] = names.flatMap((n) => (JSON.parse(readFileSync(`${DATA_DIR}${n}.rows${TAG}.json`, 'utf8')) as Row[]).map((r) => ({ ...r, market: n })));
const TENORS = [1, 3, 7, 14, 30];
const BINS: [number, number][] = [[0, 10], [10, 15], [15, 20], [20, 30], [30, 40], [40, 60], [60, 80], [80, 120], [120, 1e9]];

const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const sd = (a: number[]) => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
const max = (a: number[]) => a.reduce((s, x) => Math.max(s, x), -Infinity);
const quant = (a: number[], p: number) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? (s[Math.min(s.length - 1, Math.floor(p * s.length))] as number) : NaN;
};
const pc = (x: number, d = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : '-');
const rate = (a: Row[], f: (r: Row) => boolean) => a.filter(f).length / (a.length || 1);
const err = (r: Row) => r.pnl - r.ideal;
const isXyz = (r: Row) => BT_MARKETS[r.market]?.spec.dex === 'xyz';

function table(head: string[], body: (string | number)[][]) {
  console.log(`| ${head.join(' | ')} |`);
  console.log(`|${head.map(() => '---').join('|')}|`);
  for (const b of body) console.log(`| ${b.join(' | ')} |`);
  console.log('');
}
const cols = ['n', 'mean result', 'mean ideal', 'mean error', 'sd error', 'floor', '70%', '90%', 'worst p95', 'worst max', 'costs', 'trades'];
const line = (a: Row[]): (string | number)[] => [
  a.length,
  pc(mean(a.map((r) => r.pnl))),
  pc(mean(a.map((r) => r.ideal))),
  pc(mean(a.map(err))),
  pc(sd(a.map(err))),
  pc(rate(a, (r) => r.floor)),
  pc(rate(a, (r) => r.s70)),
  pc(rate(a, (r) => r.s90)),
  pc(quant(a.map((r) => r.worst), 0.95)),
  pc(max(a.map((r) => r.worst))),
  pc(mean(a.map((r) => r.costs))),
  mean(a.map((r) => r.trades)).toFixed(0),
];
const bySize = (set: Row[]) =>
  table(
    ['size / budget', ...cols],
    BINS.map(([a, b]) => ({ label: b > 1e6 ? `over ${a}x` : `${a} to ${b}x`, a: set.filter((r) => r.sizeX >= a && r.sizeX < b) }))
      .filter((x) => x.a.length > 0)
      .map((x) => [x.label, ...line(x.a)]),
  );

const base = rows.filter((r) => r.m === 1 && r.src === 'realized' && r.budget === 100);
const at12 = base.filter((r) => r.cushion === 1.2);
const ok12 = at12.filter((r) => !r.capped);

console.log('## A. Cushion (ATM, realized vol, $100, inside the size cap)\n');
table(['cushion', ...cols], [1, 1.1, 1.2, 1.3, 1.4].map((c) => [c.toFixed(2), ...line(base.filter((r) => r.cushion === c && !r.capped))]));

console.log('## B. Product (cushion 1.20)\n');
table(['product', ...cols], KINDS.map((k) => [k, ...line(ok12.filter((r) => r.kind === k))]));

console.log('## C. Tenor and product (cushion 1.20, inside the cap)\n');
table(['tenor', 'product', ...cols], TENORS.flatMap((t) => KINDS.map((k) => [`${t}d`, k, ...line(ok12.filter((r) => r.tenor === t && r.kind === k))])));

console.log('## D. Market (cushion 1.20, inside the cap)\n');
table(['market', 'cap', ...cols], names.map((n) => {
  const spec = BT_MARKETS[n]!.spec;
  return [n, sizeCapFor(DEFAULT_CONFIG, spec), ...line(ok12.filter((r) => r.market === n))];
}));

console.log('## E. Share of ATM quotes blocked by the cap, and median size\n');
for (const kind of ['up', 'both'] as const) {
  table([`market (${kind})`, ...TENORS.map((t) => `${t}d`)], names.map((n) => [n, ...TENORS.map((t) => {
    const a = at12.filter((r) => r.market === n && r.tenor === t && r.kind === kind);
    return `${pc(rate(a, (r) => r.capped))}, ${quant(a.map((r) => r.sizeX), 0.5).toFixed(0)}x`;
  })]));
}

console.log('## F. Size and overshoot: the same quotes ignoring the cap (ATM, cushion 1.20, $100)\n');
console.log('Crypto\n');
bySize(at12.filter((r) => !isXyz(r)));
console.log('XYZ\n');
bySize(at12.filter(isXyz));

console.log('## G. Strike (cushion 1.20, inside the cap)\n');
table(['strike', ...cols], [0.95, 0.975, 1, 1.025, 1.05].map((m) => [pc(m, 1), ...line(rows.filter((r) => r.m === m && r.src === 'realized' && r.budget === 100 && r.cushion === 1.2 && !r.capped))]));

console.log('## H. Budget (ATM, cushion 1.20, inside the cap)\n');
table(['budget', ...cols], [20, 50, 100].map((b) => [`$${b}`, ...line(rows.filter((r) => r.budget === b && r.m === 1 && r.src === 'realized' && r.cushion === 1.2 && !r.capped))]));
console.log('$20 only, by size\n');
bySize(rows.filter((r) => r.budget === 20 && r.m === 1 && !r.capped));

console.log('## I. Implied (DVOL) against realized, BTC and ETH\n');
table(['source', 'cushion', ...cols], (['realized', 'dvol'] as const).flatMap((s) => [1, 1.1, 1.2].map((c) => [
  s, c.toFixed(2),
  ...line(rows.filter((r) => (r.market === 'BTC' || r.market === 'ETH') && r.src === s && r.cushion === c && r.m === 1 && r.budget === 100 && !r.capped)),
])));

console.log('## J. Realized over life / priced vol (ATM, cushion 1.20)\n');
const ratios: [number, number][] = [[0, 0.6], [0.6, 0.8], [0.8, 1], [1, 1.2], [1.2, 1.5], [1.5, 9]];
table(['ratio', ...cols], ratios.map(([a, b]) => [`${a} to ${b}`, ...line(ok12.filter((r) => r.rvLife / r.sigma >= a && r.rvLife / r.sigma < b))]));
table(['market', 'median ratio', 'share over 1'], names.map((n) => {
  const a = ok12.filter((r) => r.market === n).map((r) => r.rvLife / r.sigma);
  return [n, quant(a, 0.5).toFixed(2), pc(a.filter((x) => x > 1).length / a.length)];
}));

console.log('## K. Costs and funding, mean share of budget (ATM, 1.20, inside the cap)\n');
table(['market', ...TENORS.map((t) => `${t}d costs / funding`)], names.map((n) => [n, ...TENORS.map((t) => {
  const a = ok12.filter((r) => r.market === n && r.tenor === t);
  return `${pc(mean(a.map((r) => r.costs)))} / ${pc(mean(a.map((r) => r.funding)), 1)}`;
})]));

console.log('## L. Loss past the budget (ATM, cushion 1.20, $100)\n');
for (const [label, set] of [['inside the cap', ok12], ['all sizes', at12]] as const) {
  const over = set.filter((r) => -r.pnl > 1);
  console.log(`${label}: ${over.length} of ${set.length} (${pc(over.length / set.length, 2)}) ended below -100%, worst ${pc(max(set.map((r) => -r.pnl)), 1)}`);
}

console.log('\n## M. Rebalance band (ATM, cushion 1.20, $100, inside the cap)\n');
const bands = names.flatMap((n) => {
  try {
    return (JSON.parse(readFileSync(`${DATA_DIR}${n}.band.json`, 'utf8')) as (Row & { band: number })[]).map((r) => ({ ...r, market: n }));
  } catch {
    return [];
  }
});
for (const kind of KINDS) {
  table([`band (${kind})`, ...cols], [0.05, 0.08, 0.1, 0.15, 0.2].map((b) => [b.toFixed(2), ...line(bands.filter((r) => r.kind === kind && r.band === b))]));
}
table(['band, 7d and longer', 'product', ...cols], KINDS.flatMap((k) => [0.05, 0.1, 0.15].map((b) => [b.toFixed(2), k, ...line(bands.filter((r) => r.kind === k && r.band === b && r.tenor >= 7))])));

console.log('## N. XYZ by market and size, ignoring the cap (ATM, cushion 1.20, $100)\n');
for (const n of names.filter((x) => BT_MARKETS[x]!.spec.dex === 'xyz')) {
  console.log(`${n}\n`);
  bySize(at12.filter((r) => r.market === n));
}
