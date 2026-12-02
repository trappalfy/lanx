/**
 * Replication backtest. Walks 1m bars (4 prices per bar, adverse side first) with the
 * same core functions the engine uses: hedge, band, shrink, floor.
 *
 *   pnpm backtest:run BTC
 */
import { readFileSync, writeFileSync } from 'node:fs';
import {
  bandFor, DEFAULT_CONFIG, HOURS_PER_YEAR, hedgeTarget, optionSize, payoffAtExpiry, pricingVol, realizedVol,
  rebalanceDelta, roundPx, roundSz, shrinksReached, shrunkSize, sizeCapFor, tradableDelta, unitPrice,
  KINDS, MS_PER_YEAR, type Kind,
} from '@lanx/core';
import { BT_MARKETS, DATA_DIR, FROM, TEST_FROM, TO } from './markets';

const name = process.argv[2] as string;
const mk = BT_MARKETS[name];
if (!mk) throw new Error(`unknown market ${name}`);
const cfg = DEFAULT_CONFIG;
/** `BT_TAG=x` keeps a run apart from the earlier ones. */
const TAG = process.env.BT_TAG ? `.${process.env.BT_TAG}` : '';

const raw = readFileSync(`${DATA_DIR}${name}.f64`);
const bars = new Float64Array(raw.buffer, raw.byteOffset, raw.byteLength / 8);
const nBars = bars.length / 4;

// Funding rate per hour bucket.
const fundingH = new Float64Array(Math.ceil((TO - FROM) / 3_600_000));
for (const [t, r] of JSON.parse(readFileSync(`${DATA_DIR}${name}.funding.json`, 'utf8')) as [number, number][]) {
  const k = Math.round((t - FROM) / 3_600_000);
  if (k >= 0 && k < fundingH.length) fundingH[k] = r;
}

// Realized 30d volatility, refreshed hourly.
const closesH: number[] = [];
for (let k = 59; k < nBars; k += 60) closesH.push(bars[k * 4 + 3] as number);
const realizedH = new Float64Array(closesH.length + 1);
for (let h = 720; h <= closesH.length; h++) {
  realizedH[h] = realizedVol(closesH.slice(h - 720, h), HOURS_PER_YEAR) ?? 0;
}
let dvolH: Float64Array | null = null;
if (mk.dvol) {
  dvolH = new Float64Array(closesH.length + 1);
  const rows = JSON.parse(readFileSync(`${DATA_DIR}${name}.dvol.json`, 'utf8')) as [number, number][];
  for (const [t, v] of rows) {
    const h = Math.round((t - FROM) / 3_600_000);
    if (h >= 0 && h < dvolH.length) dvolH[h] = v;
  }
  for (let h = 1; h < dvolH.length; h++) if (dvolH[h] === 0) dvolH[h] = dvolH[h - 1] as number;
}

export interface Row {
  kind: Kind; tenor: number; m: number; cushion: number; src: string; budget: number; capped: boolean;
  sizeX: number; sigma: number; rvLife: number;
  pnl: number; ideal: number; gross: number; costs: number; funding: number; worst: number;
  floor: boolean; s70: boolean; s90: boolean; trades: number; ended: number;
}

function sim(kind: Kind, entryBar: number, tenor: number, m: number, cushion: number, src: 'realized' | 'dvol', budget: number, enforceCap: boolean, band = bandFor(cfg, kind)): Row | null {
  const mkt = mk as NonNullable<typeof mk>;
  const volAt = (h: number) => pricingVol(((src === 'dvol' ? dvolH : realizedH) as Float64Array)[h] as number, cushion, cfg.minBaseVol);
  const S0 = bars[entryBar * 4] as number;
  const K = roundPx(S0 * m, mkt.spec.szDecimals);
  const endBar = entryBar + tenor * 1440;
  if (endBar > nBars) return null;
  const sigma0 = volAt(Math.floor(entryBar / 60));
  const T0 = (tenor * 86_400_000) / MS_PER_YEAR;
  const i0 = { S: S0, K, T: T0, sigma: sigma0 };
  const unit = unitPrice(kind, i0);
  let q = optionSize(budget, unit);
  const sizeX = (q * S0) / budget;
  const cap = sizeCapFor(cfg, mkt.spec);
  const capped = sizeX > cap;
  if (capped && enforceCap) return null;
  const q0 = q;

  let cash = 0, held = 0, costs = 0, fund = 0, trades = 0, shrinks = 0, worst = 0;
  let floorAt = -1, s70 = false, s90 = false;
  const feeRate = mkt.takerFee + cfg.lanxFee;
  const trade = (sz: number, px: number) => {
    if (sz === 0) return;
    const fill = px * (1 + Math.sign(sz) * mkt.slippage);
    cash -= sz * fill;
    costs += Math.abs(sz) * (fill * feeRate + px * mkt.slippage);
    cash -= Math.abs(sz) * fill * feeRate;
    held += sz;
    trades++;
  };

  trade(tradableDelta(hedgeTarget(kind, q, i0), S0, mkt.spec.szDecimals, cfg.minOrderUsd), S0);
  let sumSq = 0, prev = S0, lastPx = S0;
  let ended = endBar;

  outer: for (let b = entryBar; b < endBar; b++) {
    const o = bars[b * 4] as number, hi = bars[b * 4 + 1] as number, lo = bars[b * 4 + 2] as number, c = bars[b * 4 + 3] as number;
    const path = c >= o ? [o, lo, hi, c] : [o, hi, lo, c];
    const sigma = volAt(Math.floor(b / 60));
    const T = ((endBar - b) * 60_000) / MS_PER_YEAR;
    for (const S of path) {
      lastPx = S;
      const loss = -(cash + held * S + fund);
      if (loss > worst) worst = loss;
      if (loss >= cfg.floorClose * budget) {
        floorAt = b;
        trade(-held, S);
        ended = b;
        break outer;
      }
      const i = { S, K, T, sigma };
      const n = shrinksReached(loss, budget, cfg.shrinkLevels, shrinks);
      if (n > shrinks) {
        shrinks = n;
        if (n >= 1) s70 = true;
        if (n >= 2) s90 = true;
        q = shrunkSize(kind, q, budget, loss, i);
      }
      const d = rebalanceDelta({ target: hedgeTarget(kind, q, i), held, q, mark: S, szDecimals: mkt.spec.szDecimals, band, minOrderUsd: cfg.minOrderUsd });
      trade(d, S);
    }
    sumSq += Math.log(c / prev) ** 2;
    prev = c;
    if (b % 60 === 59) fund -= held * c * (fundingH[Math.floor(b / 60) + 1] ?? 0);
  }
  if (floorAt < 0) trade(-held, lastPx);
  const sT = bars[(endBar - 1) * 4 + 3] as number;
  const pnl = cash + fund;
  const mins = ended - entryBar;
  return {
    kind, tenor, m, cushion, src, budget, capped, sizeX, sigma: sigma0,
    rvLife: Math.sqrt((sumSq / Math.max(1, mins)) * 525_600),
    pnl: pnl / budget, ideal: payoffAtExpiry(kind, q0, K, budget, sT) / budget, gross: (pnl + costs - fund) / budget,
    costs: costs / budget, funding: fund / budget, worst: Math.max(worst, -pnl) / budget,
    floor: floorAt >= 0, s70, s90, trades, ended: mins / (tenor * 1440),
  };
}

const firstBar = (TEST_FROM - FROM) / 60_000;
const step = 12 * 60;

// `BAND_SWEEP=1` only varies the rebalance band: ATM, cushion 1.20, $100.
if (process.env.BAND_SWEEP) {
  const out: (Row & { band: number })[] = [];
  for (const tenor of [1, 3, 7, 14, 30])
    for (let e = firstBar; e + tenor * 1440 <= nBars; e += step)
      for (const kind of KINDS)
        for (const band of [0.05, 0.08, 0.1, 0.15, 0.2]) {
          const r = sim(kind, e, tenor, 1, 1.2, 'realized', 100, true, band);
          if (r) out.push({ ...r, band });
        }
  writeFileSync(`${DATA_DIR}${name}.band.json`, JSON.stringify(out));
  console.log(name, 'band rows', out.length);
  process.exit(0);
}

const rows: Row[] = [];
for (const tenor of [1, 3, 7, 14, 30]) {
  for (let e = firstBar; e + tenor * 1440 <= nBars; e += step) {
    for (const kind of KINDS) {
      const add = (m: number, cu: number, src: 'realized' | 'dvol', budget: number) => {
        const r = sim(kind, e, tenor, m, cu, src, budget, false);
        if (r) rows.push(r);
      };
      for (const cu of [1.0, 1.1, 1.2, 1.3, 1.4]) add(1, cu, 'realized', 100);
      for (const m of [0.95, 0.975, 1.025, 1.05]) add(m, 1.2, 'realized', 100);
      for (const budget of [20, 50]) add(1, 1.2, 'realized', budget);
      if (dvolH) for (const cu of [1.0, 1.1, 1.2]) add(1, cu, 'dvol', 100);
    }
  }
}
writeFileSync(`${DATA_DIR}${name}.rows${TAG}.json`, JSON.stringify(rows));
console.log(name, rows.length);
