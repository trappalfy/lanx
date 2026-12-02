'use client';

import { useEffect, useRef, useState } from 'react';
import { hedgeTarget, optionSize, payoffAtExpiry, unitPrice } from '@lanx/core';
import styles from './hedgeScene.module.css';

/**
 * The formulas, and what they do: as the page scrolls the price walks from 92% to 108%
 * of the strike and the hedge bars follow the delta. Uses the product's own maths on a
 * unit strike, 7 days, 60% volatility.
 */
const K = 100;
const IN = { K, T: 7 / 365, sigma: 0.6 };
const B = 1;
const Q = optionSize(B, unitPrice('up', { ...IN, S: K }));
const W = 520;
const H = 170;
const LO = 90;
const HI = 110;
const TOP = payoffAtExpiry('up', Q, K, B, HI) * 1.12;
const x = (s: number) => ((s - LO) / (HI - LO)) * W;
const y = (s: number) => 16 + ((TOP - (unitPrice('up', { ...IN, S: s }) * Q - B)) / (TOP + 1.25)) * (H - 32);

const PATH = Array.from({ length: 81 }, (_, n) => {
  const s = LO + ((HI - LO) * n) / 80;
  return `${n ? 'L' : 'M'}${x(s).toFixed(1)} ${y(s).toFixed(1)}`;
}).join('');

export function HedgeScene() {
  const ref = useRef<HTMLDivElement>(null);
  const [s, setS] = useState(96);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const k = Math.max(0, Math.min(1, (vh * 0.92 - r.top) / (vh * 0.92 + r.height * 0.15)));
      // A path with a pull-back reads as a market, a straight line reads as a slider.
      setS(92 + 16 * k + 2.2 * Math.sin(k * Math.PI * 3));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, []);

  const px = Math.max(LO + 0.5, Math.min(HI - 0.5, s));
  const dUp = hedgeTarget('up', 1, { ...IN, S: px });
  const dBoth = hedgeTarget('both', 1, { ...IN, S: px });

  return (
    <div ref={ref} className={styles.panel}>
      <div className={styles.formulas}>
        <div>
          <span>Up</span>
          <code>q = B / C(S, K, T, σ)</code>
          <code>hedge = q · N(d₁)</code>
        </div>
        <div>
          <span>Both</span>
          <code>q = B / (C + P)</code>
          <code>hedge = q · (2N(d₁) − 1)</code>
        </div>
      </div>

      <div className={styles.scene}>
        <svg viewBox={`0 0 ${W} ${H}`} className={styles.svg} aria-hidden="true">
          <line x1={x(K)} x2={x(K)} y1="8" y2={H - 8} className={styles.strike} />
          <path d={PATH} className={styles.curve} />
          <line x1={x(px)} x2={x(px)} y1={y(px)} y2={H - 6} className={styles.drop} />
          <circle cx={x(px)} cy={y(px)} r="10" className={styles.halo} />
          <circle cx={x(px)} cy={y(px)} r="4" className={styles.dot} />
          <text x={x(K) + 8} y="20" className={styles.txt}>
            strike
          </text>
        </svg>
        <dl className={styles.reads}>
          <div>
            <dt>Price</dt>
            <dd>{px.toFixed(1)}% of strike</dd>
          </div>
          <div>
            <dt>Up hedge</dt>
            <dd>
              <i className={styles.bar}>
                <b style={{ width: `${dUp * 100}%` }} />
              </i>
              <span className={styles.val}>{dUp.toFixed(2)} q</span>
            </dd>
          </div>
          <div>
            <dt>Both hedge</dt>
            <dd>
              <i className={`${styles.bar} ${styles.centered}`}>
                <b style={dBoth >= 0 ? { left: '50%', width: `${dBoth * 50}%` } : { right: '50%', width: `${-dBoth * 50}%` }} />
              </i>
              <span className={styles.val}>
                {dBoth >= 0 ? '+' : '−'}
                {Math.abs(dBoth).toFixed(2)} q
              </span>
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
