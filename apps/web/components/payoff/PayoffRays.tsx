'use client';

import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { KINDS, type Kind } from '@lanx/core';
import { useMedia, useReducedMotion } from '@/lib/client/live';
import { barCount, drawable, isTick, raysBars, raysLayout, raysScene, type Label, type RaysInput, type RaysLayout, type RaysVariant } from './raysLayout';
import { useRaysTween, type Frame } from './useRaysTween';
import styles from './rays.module.css';

export interface PayoffRaysProps {
  kind: Kind;
  coin: string;
  /** Mark price. */
  spot: number;
  strike: number;
  /** Current option size, after any resizing. */
  size: number;
  budget: number;
  /** Volatility with its cushion over the time left. Sets the price range. */
  sigmaSqrtT: number;
  variant?: RaysVariant;
  /** Number of bars, odd. */
  bars?: number;
  /** Plot height in px, mini only. */
  height?: number;
  interactive?: boolean;
  autoCycle?: boolean;
  onKindChange?: (kind: Kind) => void;
  onHover?: (p: { price: number; pnl: number } | null) => void;
  /** While there is nothing to draw: no numbers are made up. */
  status?: 'loading' | 'unavailable';
  /** Overrides the system setting. */
  reducedMotion?: boolean;
  className?: string;
}

const CYCLE_MS = 4000;
const SAMPLE_MS = 500;
const FOAM = '#F6FEFD';
const MINT = '#97FCE4';
const LOSS = '#ED7088';
const useIso = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Market moves pass twice a second at most; what the person changes passes at once. */
function useSampled(next: RaysInput): RaysInput {
  const [held, setHeld] = useState(next);
  const at = useRef(0);
  const tick = isTick(held, next);
  useEffect(() => {
    if (held === next) return;
    const wait = tick ? Math.max(0, at.current + SAMPLE_MS - performance.now()) : 0;
    const t = setTimeout(() => {
      at.current = performance.now();
      setHeld(next);
    }, wait);
    return () => clearTimeout(t);
  }, [held, next, tick]);
  return tick ? held : next;
}

/** Result at expiry as bars of light: one bar for each price, the current one in the middle. */
export function PayoffRays(props: PayoffRaysProps) {
  const { kind, coin, spot, strike, size, budget, sigmaSqrtT, variant = 'ticket', bars, height, interactive = variant !== 'mini', autoCycle = false, status, className } = props;
  const root = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [width, setWidth] = useState(0);
  const [onScreen, setOnScreen] = useState(false);
  const [seen, setSeen] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [held, setHeld] = useState(false);
  const system = useReducedMotion();
  const reduced = props.reducedMotion ?? system;
  const mobile = useMedia('(max-width: 640px)');

  const given = useMemo<RaysInput>(() => ({ kind, coin, spot, strike, size, budget, sigmaSqrtT, variant, bars, height }), [kind, coin, spot, strike, size, budget, sigmaSqrtT, variant, bars, height]);
  const input = useSampled(given);
  const state = status ?? (drawable(input) ? 'ready' : 'unavailable');
  const n = barCount(input, width);

  // The step chosen last, kept while only the price moves.
  const memory = useRef<{ input: RaysInput; stepPct: number; n: number } | null>(null);
  const scene = useMemo(() => {
    if (state !== 'ready' || width === 0) return null;
    const m = memory.current;
    return raysScene(input, n, m && m.n === n && isTick(m.input, input) ? m.stepPct : undefined);
  }, [state, width === 0, input, n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    memory.current = scene && { input, stepPct: scene.stepPct, n };
  }, [scene, input, n]);

  const at = scene && hover !== null && hover < scene.n ? hover : null;
  const layout = useMemo(() => (scene ? raysLayout(input, scene, width, at) : null), [scene, input, width, at]);

  useIso(() => {
    const el = plot.current;
    if (!el) return;
    setWidth(Math.round(el.getBoundingClientRect().width));
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e?.contentRect.width ?? 0)));
    ro.observe(el);
    const io = new IntersectionObserver(
      ([e]) => {
        const on = e?.isIntersecting ?? false;
        setOnScreen(on);
        if (on) setSeen(true);
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, []);

  // Frames touch the bars, their glow and what stands on them; the rest is drawn once.
  const barEls = useRef<(SVGPathElement | null)[]>([]);
  const glowEls = useRef<(SVGPathElement | null)[]>([]);
  const rays = useRef<SVGGElement>(null);
  const zero = useRef<SVGLineElement>(null);
  const frame = useRef<SVGRectElement>(null);
  const leader = useRef<SVGLineElement>(null);
  const base = useRef<SVGGElement>(null);
  const marks = useRef<SVGGElement>(null);

  useRaysTween(scene, seen, reduced, (f: Frame) => {
    if (!layout) return;
    const b = raysBars(layout, f.values, f.yMax, f.yMin, f.minH);
    b.bars.forEach((z, i) => {
      const el = barEls.current[i];
      el?.setAttribute('d', z.path);
      el?.setAttribute('fill', i === at ? FOAM : `url(#${z.profit ? 'p' : 'l'}${id})`);
      glowEls.current[i]?.setAttribute('d', z.profit ? z.path : '');
    });
    rays.current?.setAttribute('opacity', String(f.bars));
    zero.current?.setAttribute('y1', String(b.y0));
    zero.current?.setAttribute('y2', String(b.y0));
    for (const [k, v] of Object.entries({ x: b.frame.x, y: b.frame.y, width: b.frame.w, height: b.frame.h })) frame.current?.setAttribute(k, String(v));
    leader.current?.setAttribute('y2', String(Math.max(b.frame.y, layout.pill ? layout.pill.rect.y + layout.pill.rect.h : 0)));
    frame.current?.setAttribute('opacity', String(f.base));
    leader.current?.setAttribute('opacity', String(f.base));
    base.current?.setAttribute('opacity', String(f.base));
    marks.current?.setAttribute('opacity', String(f.marks));
  });

  // Hero: the three products take turns until the card is touched.
  const changeKind = useRef(props.onKindChange);
  changeKind.current = props.onKindChange;
  const cycling = autoCycle && variant === 'hero' && !reduced && onScreen && state === 'ready';
  useEffect(() => {
    if (!cycling) return;
    const t = setInterval(() => {
      if (!document.hidden) changeKind.current?.(KINDS[(KINDS.indexOf(kind) + 1) % KINDS.length] as Kind);
    }, CYCLE_MS);
    return () => clearInterval(t);
  }, [cycling, kind]);

  const tell = useRef(props.onHover);
  tell.current = props.onHover;
  const price = at === null ? undefined : scene?.prices[at];
  const pnl = at === null ? undefined : scene?.values[at];
  useEffect(() => {
    tell.current?.(price === undefined || pnl === undefined ? null : { price, pnl });
  }, [price, pnl]);
  useEffect(() => () => tell.current?.(null), []);

  // A finger leaves its bar selected; a touch anywhere else lets it go.
  useEffect(() => {
    if (!held) return;
    const out = (e: globalThis.PointerEvent) => {
      if (plot.current?.contains(e.target as Node)) return;
      setHeld(false);
      setHover(null);
    };
    document.addEventListener('pointerdown', out);
    return () => document.removeEventListener('pointerdown', out);
  }, [held]);

  const live = interactive && layout !== null;
  const pick = (e: PointerEvent) => {
    const el = plot.current;
    if (!el || !layout) return;
    const x = e.clientX - el.getBoundingClientRect().left;
    setHover(Math.max(0, Math.min(layout.n - 1, Math.round((x - layout.left) / layout.stepPx))));
  };
  const clear = () => {
    setHeld(false);
    setHover(null);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!layout) return;
    const last = layout.n - 1;
    const to: Record<string, number | null> = {
      ArrowLeft: hover === null ? last / 2 : Math.max(0, hover - 1),
      ArrowRight: hover === null ? last / 2 : Math.min(last, hover + 1),
      Home: 0,
      End: last,
      Escape: null,
    };
    const next = to[e.key];
    if (next === undefined) return;
    if (e.key !== 'Escape') e.preventDefault();
    setHover(next);
  };

  const handlers = live
    ? {
        tabIndex: 0,
        onPointerMove: pick,
        onPointerDown: (e: PointerEvent) => {
          if (e.pointerType === 'touch') setHeld(true);
          pick(e);
        },
        onPointerLeave: (e: PointerEvent) => {
          if (e.pointerType !== 'touch') clear();
        },
        // The browser took the gesture over: the page is being scrolled.
        onPointerCancel: clear,
        onKeyDown: onKey,
        onBlur: clear,
      }
    : {};

  return (
    <div ref={root} className={className ? `${styles.root} ${className}` : styles.root} data-variant={variant} data-reduced={reduced} data-state={state}>
      <div ref={plot} className={styles.plot} style={variant === 'mini' && height ? { height } : undefined} role="img" aria-label={layout?.label ?? (state === 'unavailable' ? 'Price unavailable' : 'Loading the result at expiry')} {...handlers}>
        {state === 'loading' && <Placeholder n={n} mini={variant === 'mini'} />}
        {state === 'unavailable' && (
          <>
            <svg width="100%" height="100%" aria-hidden="true">
              <line x1="0" x2="100%" y1="62%" y2="62%" stroke={FOAM} strokeOpacity="0.22" shapeRendering="crispEdges" />
            </svg>
            <p className={styles.empty}>Price unavailable</p>
          </>
        )}
        {layout && (
          <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
            <Defs id={id} width={layout.width} height={layout.height} soft={variant === 'mini' || mobile} />
            <g ref={rays}>
              <g filter={`url(#g${id})`} opacity={variant === 'mini' || mobile ? 0.45 : 0.6} fill={MINT} fillOpacity="0.55">
                {layout.values.map((_, i) => (
                  <path key={i} ref={(el) => void (glowEls.current[i] = el)} />
                ))}
              </g>
              {layout.values.map((_, i) => (
                <path key={i} ref={(el) => void (barEls.current[i] = el)} />
              ))}
            </g>
            <line ref={zero} x1="0" x2={layout.width} stroke={FOAM} strokeOpacity="0.22" />
            {layout.pill && (
              <line ref={leader} x1={Math.floor(layout.pill.x) + 0.5} x2={Math.floor(layout.pill.x) + 0.5} y1={layout.pill.rect.y + layout.pill.rect.h} stroke={FOAM} strokeOpacity="0.25" strokeDasharray="2 4" />
            )}
            <rect ref={frame} rx="5" fill="none" stroke={FOAM} strokeOpacity="0.7" />
            <g ref={base}>
              <Pill pill={layout.pill} />
              <Texts labels={layout.labels.filter((l) => l.id === 'axis')} />
            </g>
            <Marks ref={marks} layout={layout} />
            <TooltipBox tooltip={layout.tooltip} />
          </svg>
        )}
      </div>
      {live && (
        <p className="sr-only" aria-live="polite">
          {layout.spoken}
        </p>
      )}
      {variant === 'ticket' && <Legend stepPct={scene?.stepPct ?? null} />}
    </div>
  );
}

const Defs = memo(function Defs({ id, width, height, soft }: { id: string; width: number; height: number; soft: boolean }) {
  return (
    <defs>
      <linearGradient id={`p${id}`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={MINT} stopOpacity="0.95" />
        <stop offset="1" stopColor="#50D2C1" stopOpacity="0.1" />
      </linearGradient>
      <linearGradient id={`l${id}`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={LOSS} stopOpacity="0.08" />
        <stop offset="1" stopColor={LOSS} stopOpacity="0.48" />
      </linearGradient>
      <filter id={`g${id}`} filterUnits="userSpaceOnUse" x="-20" y="-20" width={width + 40} height={height + 40}>
        <feGaussianBlur stdDeviation={soft ? 2.5 : (4 * width) / 446} />
      </filter>
    </defs>
  );
});

const COLOR: Record<Label['id'], string> = { be: MINT, loss: LOSS, axis: 'rgba(246,254,253,0.4)' };

function Texts({ labels }: { labels: Label[] }) {
  return labels.map((l) => (
    <text key={`${l.id}${l.text}`} x={l.x} y={l.y} textAnchor={l.anchor} fontSize={l.size} fill={COLOR[l.id]} className={l.id === 'axis' ? styles.text : `${styles.text} ${styles.halo}`}>
      {l.text}
    </text>
  ));
}

function Pill({ pill }: { pill: RaysLayout['pill'] }) {
  if (!pill) return null;
  return (
    <>
      <rect x={pill.rect.x} y={pill.rect.y + 0.5} width={pill.rect.w} height={pill.rect.h - 1} rx="9.5" fill="#0F3933" stroke={MINT} strokeOpacity="0.25" />
      <text x={pill.x} y={pill.y} textAnchor="middle" fontSize="10.5" fill={FOAM} className={styles.text}>
        {pill.text}
      </text>
    </>
  );
}

/** Strike, breakevens and the loss label. */
function Marks({ ref, layout }: { ref: Ref<SVGGElement>; layout: RaysLayout }) {
  const { y0, strikeX, beX, labels } = layout;
  const sx = strikeX === null ? 0 : Math.floor(strikeX) + 0.5;
  return (
    <g ref={ref}>
      {strikeX !== null && <line x1={sx} x2={sx} y1={y0} y2={y0 + 8} stroke={FOAM} strokeOpacity="0.35" />}
      {beX.map((x, i) => (
        <line key={i} x1={x} x2={x} y1={y0 - 5} y2={y0 + 5} stroke={MINT} strokeWidth="1.5" />
      ))}
      <Texts labels={labels.filter((l) => l.id !== 'axis')} />
    </g>
  );
}

function TooltipBox({ tooltip: t }: { tooltip: RaysLayout['tooltip'] }) {
  if (!t) return null;
  const { x, y, w, h } = t.rect;
  return (
    <g>
      <rect x={Math.round(x) + 0.5} y={y + 0.5} width={Math.round(w) - 1} height={h - 1} rx="9" fill="#03211C" fillOpacity="0.9" stroke={MINT} strokeOpacity="0.28" />
      <text x={x + 12} y={y + 15.5} fontSize="10" fill={FOAM} fillOpacity="0.6" className={styles.text}>
        {t.title}
      </text>
      <text x={x + 12} y={y + 32} fontSize="13" fontWeight="500" fill={t.profit ? '#20A97F' : LOSS} className={styles.text}>
        {t.result}
      </text>
      <text x={x + t.priceX} y={y + 32} fontSize="10" fill={FOAM} fillOpacity="0.45" className={styles.text}>
        {t.price}
      </text>
    </g>
  );
}

function Placeholder({ n, mini }: { n: number; mini: boolean }) {
  return (
    <svg width="100%" height="100%" viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" aria-hidden="true" className={styles.loading}>
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={i + 0.24} y={mini ? 20 : 34} width="0.52" height={mini ? 60 : 38} fill={FOAM} fillOpacity="0.08" />
      ))}
    </svg>
  );
}

const Legend = memo(function Legend({ stepPct }: { stepPct: number | null }) {
  return (
    <p className={styles.legend}>
      <span>
        <svg width="8" height="12" aria-hidden="true">
          <rect width="8" height="12" rx="2" fill={MINT} />
        </svg>
        Result at expiry{stepPct === null ? '' : `, step ${stepPct}%`}
      </span>
      <span>
        <svg width="10" height="10" aria-hidden="true">
          <rect x="0.5" y="0.5" width="9" height="9" rx="3" fill="none" stroke={FOAM} strokeOpacity="0.8" />
        </svg>
        Price now
      </span>
    </p>
  );
});
