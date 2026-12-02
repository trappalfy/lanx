'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { payoff, type Kind } from '@lanx/core';
import { fmtPx, fmtUsd } from '@/lib/format';
import styles from './payoff.module.css';

interface Props {
  kind: Kind;
  q: number;
  K: number;
  budget: number;
  S: number;
  breakevens: number[];
  /** Half-width of the X axis as a share of the price. */
  span?: number;
  height?: number;
  /** Strong light on the line; used in the hero. */
  glow?: boolean;
  /** Hide numbers until live data is there. */
  ready?: boolean;
  label?: string;
}

const N = 121;
const PAD = { t: 22, r: 0, b: 24, l: 0 };
const useIso = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const ease = (t: number) => 1 - (1 - t) ** 3;

/** Payoff at expiry. The curve morphs when the product, strike or budget changes. */
export function PayoffChart({ kind, q, K, budget, S, breakevens, span = 0.2, height = 200, glow = false, ready = true, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [w, setW] = useState(360);

  useIso(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const x = Math.round(e?.contentRect.width ?? 0);
      if (x > 0) setW(x);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const lo = S * (1 - span);
  const hi = S * (1 + span);
  const inner = height - PAD.t - PAD.b;

  // Y domain: the whole budget below zero, at least 1.4 budgets above it.
  const top = useMemo(() => {
    const edge = Math.max(payoff(kind, q, K, budget, lo), payoff(kind, q, K, budget, hi));
    return Math.max(edge * 1.04, budget * 1.4);
  }, [kind, q, K, budget, lo, hi]);
  const bottom = -budget * 1.28;
  const yOf = (v: number) => PAD.t + ((top - v) / (top - bottom)) * inner;
  const xOf = (px: number) => ((px - lo) / (hi - lo)) * w;

  // Pixel targets for the curve and the zero line, animated toward.
  const target = useMemo(() => {
    const ys = new Float64Array(N + 1);
    for (let n = 0; n < N; n++) {
      const px = lo + ((hi - lo) * n) / (N - 1);
      ys[n] = PAD.t + ((top - payoff(kind, q, K, budget, px)) / (top - bottom)) * inner;
    }
    ys[N] = PAD.t + (top / (top - bottom)) * inner;
    return ys;
  }, [kind, q, K, budget, lo, hi, top, bottom, inner]);

  const cur = useRef<Float64Array | null>(null);
  const line = useRef<SVGPathElement>(null);
  const halo = useRef<SVGPathElement>(null);
  const area = useRef<SVGPathElement>(null);
  const area2 = useRef<SVGPathElement>(null);
  const zero = useRef<SVGLineElement>(null);
  const clipUp = useRef<SVGRectElement>(null);
  const clipDn = useRef<SVGRectElement>(null);
  const lastKind = useRef<Kind>(kind);

  const draw = (ys: Float64Array) => {
    let d = '';
    for (let n = 0; n < N; n++) d += `${n ? 'L' : 'M'}${((n / (N - 1)) * w).toFixed(1)} ${(ys[n] as number).toFixed(1)}`;
    const z = ys[N] as number;
    line.current?.setAttribute('d', d);
    halo.current?.setAttribute('d', d);
    const a = `${d}L${w} ${z.toFixed(1)}L0 ${z.toFixed(1)}Z`;
    area.current?.setAttribute('d', a);
    area2.current?.setAttribute('d', a);
    zero.current?.setAttribute('y1', String(z));
    zero.current?.setAttribute('y2', String(z));
    clipUp.current?.setAttribute('height', String(Math.max(0, z)));
    clipDn.current?.setAttribute('y', String(z));
    clipDn.current?.setAttribute('height', String(Math.max(0, height - z)));
  };

  useIso(() => {
    const from = cur.current;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Price ticks redraw at once; a change of product is worth watching.
    const morph = from !== null && lastKind.current !== kind && !still;
    lastKind.current = kind;
    if (!morph) {
      cur.current = target.slice();
      draw(target);
      return;
    }
    const start = from.slice();
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = ease(Math.min(1, (now - t0) / 620));
      const ys = new Float64Array(N + 1);
      for (let n = 0; n <= N; n++) ys[n] = (start[n] as number) + ((target[n] as number) - (start[n] as number)) * k;
      cur.current = ys;
      draw(ys);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, w]);

  const sy = yOf(payoff(kind, q, K, budget, S));
  const sx = xOf(S);
  const zy = yOf(0);
  const floorY = yOf(-budget);
  const marks = breakevens.filter((b) => b > lo && b < hi);

  return (
    <div ref={box} className={styles.box} style={{ height }}>
      <svg width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={label ?? `Payoff at expiry for ${kind}`}>
        <defs>
          <clipPath id={`u${id}`}>
            <rect ref={clipUp} x="0" y="0" width={w} height={zy} />
          </clipPath>
          <clipPath id={`d${id}`}>
            <rect ref={clipDn} x="0" y={zy} width={w} height={Math.max(0, height - zy)} />
          </clipPath>
          <filter id={`g${id}`} x="-20%" y="-60%" width="140%" height="220%">
            <feGaussianBlur stdDeviation={glow ? 7 : 3.5} />
          </filter>
        </defs>
        <path ref={area} clipPath={`url(#u${id})`} className={styles.profit} />
        <path ref={area2} clipPath={`url(#d${id})`} className={styles.loss} />
        <line ref={zero} x1="0" x2={w} y1={zy} y2={zy} className={styles.zero} />
        <line x1={sx} x2={sx} y1={PAD.t - 4} y2={height - PAD.b} className={styles.now} />
        <path ref={halo} className={styles.halo} filter={`url(#g${id})`} data-glow={glow} />
        <path ref={line} className={styles.line} />
        <circle cx={sx} cy={sy} r="9" className={styles.dotHalo} />
        <circle cx={sx} cy={sy} r="3.5" className={styles.dot} />
        {marks.map((b) => (
          <g key={b > K ? 'r' : 'l'} transform={`translate(${xOf(b)} ${zy})`}>
            <circle r="4" className={styles.be} />
          </g>
        ))}
      </svg>
      {ready && (
        <>
          <span className={styles.tag} style={{ left: clampPx(sx, 34, w - 34), top: 0 }}>
            {fmtPx(S)}
          </span>
          {marks.map((b) => (
            <span
              key={b > K ? 'r' : 'l'}
              className={styles.beTag}
              style={{ left: clampPx(xOf(b), 34, w - 34), top: height - PAD.b + 5 }}
            >
              {fmtPx(b)}
            </span>
          ))}
          <span className={styles.floorTag} style={kind === 'down' ? { right: 0, top: floorY + 4 } : { left: 0, top: floorY + 4 }} data-hide={kind === 'both'}>
            {fmtUsd(-budget, 0)}
          </span>
        </>
      )}
    </div>
  );
}

function clampPx(x: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, x));
}

/** Small static payoff line for cards, segments and lists. */
export function MiniPayoff({ kind, w = 120, h = 56, className, strokeWidth = 1.5 }: { kind: Kind; w?: number; h?: number; className?: string; strokeWidth?: number }) {
  const b = h * 0.78;
  const t = h * 0.14;
  const d =
    kind === 'up'
      ? `M0 ${b} L${w * 0.48} ${b} L${w} ${t}`
      : kind === 'down'
        ? `M0 ${t} L${w * 0.52} ${b} L${w} ${b}`
        : `M0 ${t} L${w * 0.5} ${b} L${w} ${t}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={className} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
    </svg>
  );
}
