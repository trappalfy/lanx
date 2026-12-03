import { breakevens, payoffAtExpiry, type Kind } from '@lanx/core';
import { displayName } from '@/lib/format';

/** Everything the payoff chart draws, worked out without React or the DOM. */

export type RaysVariant = 'hero' | 'ticket' | 'mini';

export interface RaysInput {
  kind: Kind;
  coin: string;
  spot: number;
  strike: number;
  size: number;
  budget: number;
  sigmaSqrtT: number;
  variant: RaysVariant;
  bars?: number;
  /** Plot height in px for the mini variant, where a card needs it taller than 72. */
  height?: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Prices, results and the two axes; no pixels yet. */
export interface RaysScene {
  kind: Kind;
  coin: string;
  n: number;
  stepPct: number;
  /** Half-width of the price axis as a share of the price. */
  range: number;
  prices: number[];
  values: number[];
  yMax: number;
  yMin: number;
  breakevens: number[];
  /** Axis ticks in percent. */
  ticks: number[];
}

export interface RaysBox {
  variant: RaysVariant;
  width: number;
  height: number;
  left: number;
  right: number;
  plotTop: number;
  plotBottom: number;
  stepPx: number;
  barW: number;
}

export interface Bar {
  cx: number;
  y1: number;
  path: string;
  profit: boolean;
}

export interface BarsShape {
  y0: number;
  bars: Bar[];
  frame: Rect;
}

export interface Label {
  id: 'be' | 'loss' | 'axis';
  text: string;
  x: number;
  /** Baseline. */
  y: number;
  anchor: 'start' | 'middle' | 'end';
  size: number;
  rect: Rect;
}

export interface Tooltip {
  rect: Rect;
  title: string;
  result: string;
  price: string;
  priceX: number;
  profit: boolean;
}

export interface RaysLayout extends RaysScene, RaysBox, BarsShape {
  pill: { rect: Rect; text: string; x: number; y: number } | null;
  strikeX: number | null;
  beX: number[];
  labels: Label[];
  tooltip: Tooltip | null;
  label: string;
  spoken: string;
}

const STEPS = [0.25, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
const TICKS = [0.5, 1, 2, 2.5, 5, 10, 20, 40];
const KIND_NAME: Record<Kind, string> = { up: 'Up', down: 'Down', both: 'Both' };
const MINUS = '−';
const CHAR = 0.6; // JetBrains Mono: the width of every character, in font sizes
const HALO = 2.5; // a label hides this much of what is under its edge
const PILL_TOP = 8;
const PILL_H = 19;

/** A chart needs real numbers; without them there is nothing honest to draw. */
export function drawable(i: RaysInput): boolean {
  return [i.spot, i.strike, i.size, i.budget, i.sigmaSqrtT].every((x) => Number.isFinite(x) && x > 0);
}

export function money(v: number): string {
  const r = Math.round(Math.abs(v));
  if (r === 0) return '$0';
  return `${v < 0 ? MINUS : '+'}$${r >= 10_000 ? `${(Math.abs(v) / 1000).toFixed(1)}k` : r.toLocaleString('en-US')}`;
}

export function percent(v: number): string {
  return v === 0 ? '0' : `${v < 0 ? MINUS : '+'}${Math.abs(v)}%`;
}

export function priceText(x: number): string {
  if (Math.round(x * 100) / 100 >= 1000) return Math.round(x).toLocaleString('en-US');
  if (x >= 1) return x.toFixed(2);
  return x > 0 ? x.toFixed(Math.min(20, 3 - Math.floor(Math.log10(x)))) : '0';
}

export function barCount(i: Pick<RaysInput, 'variant' | 'bars'>, width: number): number {
  if (i.bars) return i.bars % 2 ? i.bars : i.bars + 1;
  if (i.variant === 'mini') return 17;
  return i.variant === 'ticket' && width > 640 ? 33 : 25;
}

/** The smallest round step whose range covers `need`; the previous one is kept while it still fits. */
export function chooseStep(need: number, n: number, prev?: number): number {
  const half = (n - 1) / 2;
  if (prev !== undefined) {
    const range = (prev * half) / 100;
    if (need <= range && need >= 0.6 * range) return prev;
  }
  return STEPS.find((s) => (s * half) / 100 >= need - 1e-12) ?? (STEPS[STEPS.length - 1] as number);
}

/** True when only the market moved. A change made by the person redraws at once. */
export function isTick(a: RaysInput, b: RaysInput): boolean {
  return (
    a.kind === b.kind &&
    a.coin === b.coin &&
    a.budget === b.budget &&
    a.variant === b.variant &&
    a.bars === b.bars &&
    Math.abs(a.strike / a.spot - b.strike / b.spot) < 0.004 &&
    Math.abs(b.sigmaSqrtT / a.sigmaSqrtT - 1) < 0.02
  );
}

export function raysScene(i: RaysInput, n: number, prevStep?: number): RaysScene {
  const { kind, spot: S, strike: K, size: q, budget: B } = i;
  const c = (n - 1) / 2;
  const be = breakevens(kind, q, K, B);
  const far = Math.max(...be.map((b) => Math.abs(b - S))) / S;
  const need = Math.max(1.9 * far, 1.5 * i.sigmaSqrtT, (1.15 * Math.abs(K - S)) / S);
  const stepPct = chooseStep(need, n, prevStep);
  const prices = Array.from({ length: n }, (_, j) => S * (1 + ((j - c) * stepPct) / 100));
  const values = prices.map((x) => payoffAtExpiry(kind, q, K, B, x));
  const top = Math.max(...values);
  const yMax = top > 0 ? top * 1.12 : 0.25 * B;
  const rangePct = stepPct * c;
  const tick = TICKS.find((t) => 2 * Math.floor(rangePct / t + 1e-9) + 1 <= 6) as number;
  const m = Math.floor(rangePct / tick + 1e-9);
  return {
    kind,
    coin: i.coin,
    n,
    stepPct,
    range: rangePct / 100,
    prices,
    values,
    yMax,
    yMin: Math.min(-1.38 * B, -0.28 * yMax),
    breakevens: be,
    ticks: Array.from({ length: 2 * m + 1 }, (_, j) => (j - m) * tick),
  };
}

export function raysBox(variant: RaysVariant, n: number, width: number, tall?: number): RaysBox {
  const mini = variant === 'mini';
  const height = mini ? (tall ?? 72) : width < 420 ? 210 : 236;
  const side = mini ? 2 : 4;
  const stepPx = (width - 2 * side) / (n - 1);
  return { variant, width, height, left: side, right: side, plotTop: mini ? 6 : 30, plotBottom: height - (mini ? 6 : 28), stepPx, barW: stepPx * 0.52 };
}

/** Only the outer end is rounded; the end at the zero line is flat. */
export function barPath(cx: number, w: number, y0: number, y1: number, r: number): string {
  const h = Math.abs(y1 - y0);
  const rr = Math.min(r, w / 2, h);
  const dir = Math.sign(y1 - y0) || -1;
  const yc = y1 - dir * rr;
  const xL = cx - w / 2;
  const xR = cx + w / 2;
  return `M${xL},${y0} V${yc} Q${xL},${y1} ${xL + rr},${y1} H${xR - rr} Q${xR},${y1} ${xR},${yc} V${y0} Z`;
}

/** Bars for any values: the final ones, or those of one animation frame. */
export function raysBars(box: RaysBox, values: readonly number[], yMax: number, yMin: number, minH: (i: number) => number = () => 1.5): BarsShape {
  const { plotTop, plotBottom, left, stepPx, barW } = box;
  const k = (plotBottom - plotTop) / (yMax - yMin);
  const y0 = Math.floor(plotTop + yMax * k) + 0.5;
  const r = Math.min(barW / 2, 3);
  const bars = values.map((v, i): Bar => {
    const cx = left + i * stepPx;
    const profit = v >= 0;
    const y1 = y0 + (profit ? -1 : 1) * Math.max(minH(i), Math.abs(v) * k);
    return { cx, y1, path: barPath(cx, barW, y0, y1, r), profit };
  });
  const mid = bars[(bars.length - 1) / 2] as Bar;
  const h = Math.max(10, Math.abs(mid.y1 - y0) + 6);
  const x = Math.round(mid.cx - barW / 2 - 3) + 0.5;
  return { y0, bars, frame: { x, y: Math.round((y0 + mid.y1) / 2 - h / 2) + 0.5, w: 2 * (mid.cx - x), h: Math.round(h) } };
}

const overlap = (a: Rect, b: Rect, slack = 0) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > slack && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > slack;
const textBox = (x: number, y: number, w: number, size: number): Rect => ({ x, y: y - 0.8 * size, w, h: size });

export function raysLayout(i: RaysInput, s: RaysScene, width: number, hover: number | null = null): RaysLayout {
  const box = raysBox(i.variant, s.n, width, i.height);
  const shape = raysBars(box, s.values, s.yMax, s.yMin);
  const { height, left, plotTop, plotBottom, stepPx, barW } = box;
  const { y0, bars, frame } = shape;
  const c = (s.n - 1) / 2;
  const coin = displayName(i.coin);
  const half = c * stepPx;
  const xOf = (p: number) => left + half + ((p / i.spot - 1) / s.range) * half;
  const inside = (p: number) => Math.abs(p / i.spot - 1) <= s.range + 1e-12;
  const clampX = (x: number, w: number) => Math.max(0, Math.min(width - w, x));
  const full = i.variant !== 'mini';

  const beX = s.breakevens.filter(inside).map(xOf);
  const strikeX = inside(i.strike) && Math.abs(xOf(i.strike) - xOf(i.spot)) > stepPx / 2 ? xOf(i.strike) : null;

  const now = priceText(i.spot);
  const pillW = now.length * CHAR * 10.5 + 20;
  const pill = full ? { rect: { x: clampX(left + half - pillW / 2, pillW), y: PILL_TOP, w: pillW, h: PILL_H }, text: now, x: left + half, y: PILL_TOP + PILL_H / 2 + 3.8 } : null;

  const labels: Label[] = [];
  const taken: Rect[] = pill ? [pill.rect] : [];
  const place = (id: Label['id'], text: string, x: number, y: number, anchor: Label['anchor'], size: number): Label => {
    const w = text.length * CHAR * size;
    const x0 = clampX(anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2, w);
    return { id, text, x: anchor === 'start' ? x0 : anchor === 'end' ? x0 + w : x0 + w / 2, y, anchor, size, rect: textBox(x0, y, w, size) };
  };
  const add = (l: Label) => {
    labels.push(l);
    taken.push(l.rect);
  };
  const free = (r: Rect) => !taken.some((t) => overlap(r, t));

  let tooltip: Tooltip | null = null;
  const price = hover === null ? undefined : s.prices[hover];
  const pnl = hover === null ? undefined : s.values[hover];
  if (full && hover !== null && price !== undefined && pnl !== undefined) {
    const cx = (bars[hover] as Bar).cx;
    const title = hover === c ? `if ${coin} stays here` : `if ${coin} ends ${percent(Number(((hover - c) * s.stepPct).toFixed(2)))}`;
    const result = money(pnl);
    const at = priceText(price);
    const priceX = 12 + result.length * CHAR * 13 + 14;
    const w = Math.min(width, Math.max(140, 24 + title.length * CHAR * 10, priceX + at.length * CHAR * 10 + 12));
    const rect = { x: clampX(hover > c ? cx - barW / 2 - 10 - w : cx + barW / 2 + 10, w), y: plotTop + 2, w, h: 40 };
    if (pill && overlap(rect, pill.rect)) rect.y = pill.rect.y + pill.rect.h + 6;
    tooltip = { rect, title, result, price: at, priceX, profit: pnl >= 0 };
  }

  if (full) {
    // Breakevens: under the zero line, else above it, else under it on the halo.
    const spots = beX.map((x, n) => ({ x, text: priceText(s.breakevens.filter(inside)[n] as number) }));
    const [a, b] = spots;
    const near = a && b && Math.abs(b.x - a.x) < Math.max(56, ((a.text.length + b.text.length) / 2) * CHAR * 10.5 + 6);
    const wanted = near ? [{ x: (a.x + b.x) / 2, text: `${a.text} / ${b.text}` }] : spots;
    const solid = bars.map((z): Rect => ({ x: z.cx - barW / 2, y: Math.min(z.y1, y0), w: barW, h: Math.abs(z.y1 - y0) }));
    for (const t of wanted) {
      const under = place('be', t.text, t.x, y0 + 18, 'middle', 10.5);
      const over = place('be', t.text, t.x, y0 - 10, 'middle', 10.5);
      const ink = (l: Label): Rect => ({ x: l.rect.x, y: l.y - 0.73 * l.size, w: l.rect.w, h: 0.73 * l.size });
      const clear = (l: Label) => free(l.rect) && !overlap(l.rect, frame, -HALO) && !solid.some((o) => overlap(ink(l), o, HALO));
      const pick = [under, over].find(clear) ?? [under, over].find((l) => free(l.rect));
      if (pick) add(pick);
    }

    // Max loss: under the lowest bar, lower if a breakeven label is there.
    const low = bars.reduce((m, z) => (z.y1 > m.y1 + 0.01 ? z : m), bars[0] as Bar);
    const both = i.kind === 'both';
    const text = `${both ? '' : 'max loss '}${money(-i.budget)}`;
    const at = both ? { x: low.cx, anchor: 'middle' as const } : i.kind === 'up' ? { x: left + 2, anchor: 'start' as const } : { x: width - left - 2, anchor: 'end' as const };
    let loss = place('loss', text, at.x, low.y1 + (both ? 16 : 15), at.anchor, 10.5);
    for (const t of taken) if (overlap(loss.rect, t)) loss = place('loss', text, at.x, t.y + t.h + 0.8 * 10.5 + 1, at.anchor, 10.5);
    if (free(loss.rect) && loss.rect.y + loss.rect.h <= height) add(loss);

    for (const t of s.ticks) {
      const l = place('axis', percent(t), xOf(i.spot * (1 + t / 100)), plotBottom + 21, 'middle', 10);
      if (free(l.rect)) add(l);
    }
  }

  const shown = tooltip ? labels.filter((l) => !overlap(l.rect, tooltip.rect)) : labels;
  const beText = s.breakevens.map(priceText).join(' and ');
  return {
    ...s,
    ...box,
    ...shape,
    pill,
    strikeX,
    beX,
    labels: shown,
    tooltip,
    label: `Result at expiry for ${KIND_NAME[i.kind]} on ${coin}. Breakeven ${beText}. Max loss ${money(i.budget).replace('+', '')}.`,
    spoken: price === undefined || pnl === undefined ? '' : `If ${coin} ends at ${priceText(price)}, result ${money(pnl)}`,
  };
}
