import { create } from 'zustand';

/** First-visit guide: the steps, where its card goes, and whether this browser has seen it. */

export interface GuideStep {
  /** Matches the data-tour attribute of the elements this step lights. */
  id: 'markets' | 'direction' | 'budget' | 'strike' | 'payoff' | 'loss' | 'open';
  title: string;
  body: string;
  link?: { href: string; label: string };
  /** What a phone shows during this step. */
  mobile: { view: 'list' | 'market'; sheet: boolean };
}

const TICKET = { view: 'market', sheet: true } as const;

export const GUIDE_STEPS: GuideStep[] = [
  {
    id: 'markets',
    title: 'Pick a market',
    body: 'Crypto, stocks, indices and commodities, each on its own tab, with live prices from Hyperliquid. Pick one to see its chart.',
    mobile: { view: 'list', sheet: false },
  },
  {
    id: 'direction',
    title: 'Choose a direction',
    body: 'Up gains when the price ends above the strike. Down gains when it ends below. Both gains when the price moves far enough either way. Each one first has to earn back its budget.',
    mobile: TICKET,
  },
  {
    id: 'budget',
    title: 'Set a budget',
    body: 'This is the amount you are prepared to lose. Lanx divides it by the price of one option, and that gives your option size. A bigger budget buys a bigger size.',
    mobile: TICKET,
  },
  {
    id: 'strike',
    title: 'Strike and expiry',
    body: 'The strike is the price your option is measured from. ATM means the price right now. Expiry is when the position closes by itself. A strike further away or a shorter expiry buys more size for the same budget, but a payoff is less likely.',
    mobile: TICKET,
  },
  {
    id: 'payoff',
    title: 'Where you make money',
    body: 'The chart shows your result at expiry for each price. Past the breakeven you are in profit, and every further move your way adds to it. Touch or hover the chart to read the result at any price.',
    mobile: TICKET,
  },
  {
    id: 'loss',
    title: 'Where you lose',
    body: 'If the price ends short of the breakeven, you lose part or all of the budget. Lanx watches the loss: at 70% and 90% of the budget it makes the position smaller, and at 97% it closes it. A fast jump in price, fees and funding can still take a loss a little past the budget.',
    link: { href: '/docs#risks', label: 'Read the risks' },
    mobile: TICKET,
  },
  {
    id: 'open',
    title: 'Open and follow',
    body: 'Open a position here. The first time, the app takes you through the setup: connect a wallet, sign in, enable trading and add USDC on Hyperliquid. Your money stays in your own Hyperliquid account. Follow or close a position any time in Positions.',
    mobile: { view: 'market', sheet: false },
  },
];

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Size {
  w: number;
  h: number;
}

const MARGIN = 12;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Where the card goes. Desktop: beside the first hole (right, left, below, above), kept in the window.
 * Phones: full width, at the bottom when the hole fits above it, at the top when it fits below,
 * otherwise on the side that keeps the top of the hole in sight.
 */
export function placeCard(holes: Rect[], card: Size, vp: Size, mobile: boolean, gap = 16): { x: number; y: number } {
  const a = holes[0];
  if (mobile) {
    const low = vp.h - MARGIN - card.h;
    if (!a || a.y + a.h <= low - gap) return { x: MARGIN, y: low };
    if (a.y >= MARGIN + card.h + gap) return { x: MARGIN, y: MARGIN };
    return { x: MARGIN, y: a.y < vp.h / 2 ? low : MARGIN };
  }
  if (!a) return { x: (vp.w - card.w) / 2, y: (vp.h - card.h) / 2 };
  const y = clamp(a.y, MARGIN, vp.h - MARGIN - card.h);
  const x = clamp(a.x, MARGIN, vp.w - MARGIN - card.w);
  if (a.x + a.w + gap + card.w <= vp.w - MARGIN) return { x: a.x + a.w + gap, y };
  if (a.x - gap - card.w >= MARGIN) return { x: a.x - gap - card.w, y };
  if (a.y + a.h + gap + card.h <= vp.h - MARGIN) return { x, y: a.y + a.h + gap };
  if (a.y - gap - card.h >= MARGIN) return { x, y: a.y - gap - card.h };
  return { x: (vp.w - card.w) / 2, y: vp.h - MARGIN - card.h };
}

/** Keeps holes inside the window and out from under the card, so the card never covers what it explains. */
export function clipHoles(holes: Rect[], card: Rect, vp: Size): Rect[] {
  const out: Rect[] = [];
  for (const r of holes) {
    let top = Math.max(r.y, 0);
    let bottom = Math.min(r.y + r.h, vp.h);
    const across = r.x < card.x + card.w && r.x + r.w > card.x;
    if (across && top < card.y + card.h + MARGIN && bottom > card.y - MARGIN) {
      if (card.y + card.h / 2 > (top + bottom) / 2) bottom = Math.min(bottom, card.y - MARGIN);
      else top = Math.max(top, card.y + card.h + MARGIN);
    }
    if (bottom - top > 0) out.push({ x: r.x, y: top, w: r.w, h: bottom - top });
  }
  return out;
}

/**
 * Turns the measured elements of a step into holes: padded, joined when stacked close together
 * at about the same width (strike and expiry read as one), largest first, because the card is placed by the first.
 */
export function holesFor(rects: Rect[], pad: number, join = 40): Rect[] {
  const list = rects
    .filter((r) => r.w > 0 && r.h > 0)
    .map((r) => ({ x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }))
    .sort((a, b) => a.y - b.y);
  const out: Rect[] = [];
  for (const r of list) {
    const prev = out.find((o) => Math.min(o.x + o.w, r.x + r.w) - Math.max(o.x, r.x) >= 0.8 * Math.max(o.w, r.w) && r.y - (o.y + o.h) <= join);
    if (!prev) {
      out.push(r);
      continue;
    }
    const x = Math.min(prev.x, r.x);
    const y = Math.min(prev.y, r.y);
    Object.assign(prev, { x, y, w: Math.max(prev.x + prev.w, r.x + r.w) - x, h: Math.max(prev.y + prev.h, r.y + r.h) - y });
  }
  return out.sort((a, b) => b.w * b.h - a.w * a.h);
}

/**
 * How far to scroll (positive is down) so a span of elements sits inside the part of a scroll box that can be
 * seen: below its top, above anything pinned to its bottom. A span taller than that shows its top.
 */
export function revealBy(span: { top: number; bottom: number }, view: { top: number; bottom: number }, margin = 16): number {
  const lo = view.top + margin;
  const hi = view.bottom - margin;
  if (span.bottom - span.top <= hi - lo) {
    if (span.top < lo) return span.top - lo;
    if (span.bottom > hi) return span.bottom - hi;
    return 0;
  }
  if (span.top >= lo && span.top <= (view.top + view.bottom) / 2) return 0;
  return span.top - lo;
}

const KEY = 'lanx.guide';
type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Blocked storage counts as seen: the guide stays reachable from the header and never loops. */
export function seen(store?: Pick<Storage, 'getItem'>): boolean {
  try {
    return (store ?? window.localStorage).getItem(KEY) === '1';
  } catch {
    return true;
  }
}

export function markSeen(store?: Store): void {
  try {
    (store ?? window.localStorage).setItem(KEY, '1');
  } catch {
    // The flag cannot be kept, so the guide may show again on the next visit.
  }
}

/** Opens the guide from anywhere in the app. */
export const useGuide = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));
