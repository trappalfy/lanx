'use client';

import { useState } from 'react';
import { KINDS, optionSize, unitPrice, type Kind } from '@lanx/core';
import { PayoffRays } from '@/components/payoff/PayoffRays';
import type { RaysVariant } from '@/components/payoff/raysLayout';

const VARIANTS: RaysVariant[] = ['hero', 'ticket', 'mini'];
const SIGMA = 0.56;
const COINS = { BTC: 59_450, 'xyz:NVDA': 187.4, DOGE: 0.12345 };

/** Every state of the payoff chart on one page. */
export function Bench() {
  const [coin, setCoin] = useState<keyof typeof COINS>('BTC');
  const [move, setMove] = useState(0);
  const [strike, setStrike] = useState(100);
  const [budget, setBudget] = useState(100);
  const [days, setDays] = useState(7);
  const [width, setWidth] = useState(446);
  const [reduced, setReduced] = useState(false);
  const [status, setStatus] = useState<'ready' | 'loading' | 'unavailable'>('ready');
  const [cycle, setCycle] = useState<Kind>('up');
  const [hover, setHover] = useState('');

  const base = COINS[coin];
  const spot = base * (1 + move / 100);
  const K = (base * strike) / 100;
  const sigmaSqrtT = SIGMA * Math.sqrt(days / 365);
  const props = (kind: Kind) => ({
    kind, coin, spot, strike: K, budget, sigmaSqrtT, reducedMotion: reduced || undefined,
    size: optionSize(budget, unitPrice(kind, { S: base, K, T: days / 365, sigma: SIGMA })),
    status: status === 'ready' ? undefined : status,
    onHover: (p: { price: number; pnl: number } | null) => setHover(p ? `${p.price.toFixed(2)} / ${p.pnl.toFixed(2)}` : ''),
  });
  const slider = (name: string, v: number, set: (x: number) => void, min: number, max: number, step: number) => (
    <label key={name} style={{ display: 'grid', gridTemplateColumns: '70px 160px 60px', gap: 8 }}>
      {name}
      <input type="range" aria-label={name} min={min} max={max} step={step} value={v} onChange={(e) => set(Number(e.target.value))} />
      <span className="mono">{v}</span>
    </label>
  );

  return (
    <div style={{ padding: 24, fontSize: 13 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 28px', marginBottom: 24 }}>
        {slider('Price %', move, setMove, -15, 15, 0.1)}
        {slider('Strike %', strike, setStrike, 85, 115, 0.5)}
        {slider('Budget', budget, setBudget, 5, 20_000, 5)}
        {slider('Days', days, setDays, 0.05, 60, 0.05)}
        {slider('Width', width, setWidth, 260, 760, 1)}
        <select aria-label="Coin" value={coin} onChange={(e) => setCoin(e.target.value as keyof typeof COINS)}>
          {Object.keys(COINS).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select aria-label="State" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          {['ready', 'loading', 'unavailable'].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <label>
          <input type="checkbox" aria-label="Reduced motion" checked={reduced} onChange={(e) => setReduced(e.target.checked)} /> Reduced motion
        </label>
        <output className="mono">{hover}</output>
      </div>
      <div className="glass" style={{ width: width + 46, padding: 22, marginBottom: 24 }} data-bench="cycle">
        <PayoffRays {...props(cycle)} variant="hero" autoCycle onKindChange={setCycle} />
      </div>
      {VARIANTS.map((v) => (
        <div key={v} style={{ display: 'flex', flexWrap: 'wrap', gap: 24, marginBottom: 24 }}>
          {KINDS.map((k) => (
            <div key={k} className="glass" style={{ width: width + 46, padding: 22 }} data-bench={`${v}-${k}`}>
              <PayoffRays {...props(k)} variant={v} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
