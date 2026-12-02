/** Fails when site or app copy contains something the brief forbids. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['apps/web/app', 'apps/web/components', 'apps/web/lib'];
const banned = [
  /audited/i,
  /options on hyperliquid, built from perps/i,
  /risk-free/i,
  /guarantee/i,
  /no liquidation/i,
  /exactly your budget/i,
  /you can.?t lose more than your budget/i,
  /revolutionary|\bunlock|seamless/i,
  /[—→]/,
];
const files = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? files(join(d, n)) : /\.(tsx?|mdx)$/.test(n) ? [join(d, n)] : []));

let bad = 0;
for (const root of roots)
  for (const f of files(root))
    readFileSync(f, 'utf8')
      .split('\n')
      .forEach((l, n) => {
        for (const b of banned)
          if (b.test(l)) {
            console.log(`${f}:${n + 1} ${b}: ${l.trim().slice(0, 100)}`);
            bad++;
          }
      });
console.log(bad ? `${bad} problem(s)` : 'copy ok');
process.exit(bad ? 1 : 0);
