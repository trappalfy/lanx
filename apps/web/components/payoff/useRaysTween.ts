import { useEffect, useLayoutEffect, useRef } from 'react';
import type { RaysScene } from './raysLayout';

/** Tweens of the payoff chart: values and the two ends of the Y axis, never SVG attributes. */

export type Cause = 'enter' | 'kind' | 'live' | 'range' | 'snap';

export interface Look {
  values: readonly number[];
  yMax: number;
  yMin: number;
  /** Opacity of the bars, of the pill and axis, and of the breakeven and loss labels. */
  bars: number;
  base: number;
  marks: number;
}

export interface Frame extends Look {
  minH: (i: number) => number;
  done: boolean;
}

export interface Tween {
  cause: Cause;
  reduced: boolean;
  from: Look;
  to: RaysScene;
  t0: number;
}

const FULL = () => 1.5;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const mix = (a: number, b: number, p: number) => a + (b - a) * p;

/** cubic-bezier(.16, 1, .3, 1) */
export function easeOut(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const bez = (u: number, a: number, b: number) => 3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u ** 2 * b + u ** 3;
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 24; k++) {
    const u = (lo + hi) / 2;
    if (bez(u, 0.16, 0.3) < t) lo = u;
    else hi = u;
  }
  return bez((lo + hi) / 2, 1, 1);
}

export function causeOf(prev: RaysScene | null, next: RaysScene): Cause {
  if (!prev) return 'enter';
  if (prev.n !== next.n) return 'snap';
  if (prev.stepPct !== next.stepPct || prev.coin !== next.coin) return 'range';
  return prev.kind === next.kind ? 'live' : 'kind';
}

const rest = (to: RaysScene): Frame => ({ values: to.values, yMax: to.yMax, yMin: to.yMin, bars: 1, base: 1, marks: 1, minH: FULL, done: true });

export function frameAt(w: Tween, ms: number): Frame {
  const { to, from, cause } = w;
  const end = rest(to);
  const c = (to.n - 1) / 2;
  if (w.reduced) {
    if (cause !== 'kind' && cause !== 'range') return end;
    const a = clamp01(ms / 150);
    return { ...end, bars: a, base: cause === 'range' ? a : 1, marks: a, done: a === 1 };
  }
  switch (cause) {
    case 'enter': {
      const p = (i: number) => easeOut((ms - 18 * Math.abs(i - c)) / 700);
      const a = clamp01((ms - 300) / 200);
      return { ...end, values: to.values.map((v, i) => v * p(i)), base: a, marks: a, minH: (i) => 1.5 * p(i), done: ms >= 700 + 18 * c };
    }
    case 'kind': {
      const y = easeOut(ms / 520);
      const values = to.values.map((v, i) => mix(from.values[i] ?? v, v, easeOut((ms - 14 * Math.abs(i - c)) / 520)));
      return { ...end, values, yMax: mix(from.yMax, to.yMax, y), yMin: mix(from.yMin, to.yMin, y), marks: clamp01((ms - 300) / 200), done: ms >= 520 + 14 * c };
    }
    case 'live': {
      const p = easeOut(ms / 300);
      return { ...end, values: to.values.map((v, i) => mix(from.values[i] ?? v, v, p)), yMax: mix(from.yMax, to.yMax, p), yMin: mix(from.yMin, to.yMin, p), done: ms >= 300 };
    }
    case 'range': {
      if (ms < 300) return { ...from, bars: from.bars * (1 - ms / 300), base: 0, marks: 0, minH: FULL, done: false };
      const p = easeOut((ms - 300) / 400);
      const a = clamp01((ms - 400) / 200);
      return { ...end, values: to.values.map((v) => v * p), base: a, marks: a, minH: () => 1.5 * p, done: ms >= 700 };
    }
    case 'snap':
      return end;
  }
}

const useIso = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Draws `scene` through `draw`, moving from what is on screen now.
 * Runs frames only while something moves; waits for `seen` before the first one.
 */
export function useRaysTween(scene: RaysScene | null, seen: boolean, reduced: boolean, draw: (f: Frame) => void) {
  const st = useRef<{ target: RaysScene | null; tween: Tween | null; look: Frame | null; raf: number }>({ target: null, tween: null, look: null, raf: 0 });
  const paint = useRef(draw);
  paint.current = draw;

  useIso(() => {
    const s = st.current;
    const tick = (now: number) => {
      s.raf = 0;
      const w = s.tween;
      if (!w) return;
      if (w.t0 < 0) w.t0 = now;
      s.look = frameAt(w, now - w.t0);
      paint.current(s.look);
      if (s.look.done) s.tween = null;
      else s.raf = requestAnimationFrame(tick);
    };

    if (!scene) {
      s.target = null;
      s.tween = null;
      s.look = null;
      return;
    }
    if (!seen) {
      s.look = { ...rest(scene), values: scene.values.map(() => 0), base: reduced ? 1 : 0, marks: reduced ? 1 : 0, minH: () => 0 };
      if (reduced) s.look = rest(scene);
    } else if (s.target !== scene) {
      const cause = causeOf(s.target, scene);
      s.target = scene;
      // A price tick in the middle of a longer movement changes where it lands, not how it moves.
      if (cause === 'live' && s.tween && s.tween.cause !== 'live') s.tween.to = scene;
      else {
        s.tween = { cause, reduced, from: s.look ?? rest(scene), to: scene, t0: -1 };
        s.look = frameAt(s.tween, 0);
        if (s.look.done) s.tween = null;
      }
    }
    if (s.look) paint.current(s.look);
    if (s.tween && !s.raf) s.raf = requestAnimationFrame(tick);
  });

  useEffect(() => {
    const s = st.current;
    return () => {
      cancelAnimationFrame(s.raf);
      s.raf = 0;
    };
  }, []);
}
