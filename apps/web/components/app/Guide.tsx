'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { GUIDE_STEPS, clipHoles, holesFor, markSeen, placeCard, revealBy, seen, useGuide, type Rect } from '@/lib/client/guide';
import { useTicket } from '@/lib/client/ticket';
import styles from './guide.module.css';

const PAD = 6;
const RADIUS = 14;
const PHONE = '(max-width: 900px)';

function roundRect({ x, y, w, h }: Rect): string {
  const r = Math.min(RADIUS, w / 2, h / 2);
  return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}

const shown = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};
/** The elements a step lights, as they sit on screen now. Hidden ones (the other layout, a closed sheet) drop out. */
const targets = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`)].filter(shown);
/** What sits over scrolled content: the ticket's sticky open button, the phone sheet's grip. */
const covers = () => [...document.querySelectorAll<HTMLElement>('[data-tour-cover]')].filter(shown);
const rectOf = (el: HTMLElement): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

type Box = HTMLElement | Window | null;
const boxes = new WeakMap<HTMLElement, Box>();
/**
 * What scrolls an element: the nearest ancestor that clips its content (the ticket column, the phone sheet),
 * the window, or nothing when something fixed holds it in place (the phone's open button and tab bar).
 */
function boxOf(el: HTMLElement): Box {
  if (boxes.has(el)) return boxes.get(el) ?? null;
  let box: Box = window;
  for (let p: HTMLElement | null = el; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (p !== el && /auto|scroll|hidden/.test(cs.overflowY)) {
      box = p;
      break;
    }
    if (cs.position === 'fixed') {
      box = null;
      break;
    }
  }
  boxes.set(el, box);
  return box;
}
const boxRect = (box: Box) => {
  const r = box instanceof HTMLElement ? box.getBoundingClientRect() : null;
  return { top: Math.max(0, r?.top ?? 0), bottom: Math.min(innerHeight, r?.bottom ?? innerHeight), left: r?.left ?? 0, right: r?.right ?? innerWidth };
};

/** The part of a scroll box that can be seen: below a cover pinned to its top, above one pinned to its bottom. */
function viewOf(el: HTMLElement, box: Box, x?: { left: number; right: number }): { top: number; bottom: number } {
  let { top, bottom } = boxRect(box);
  const mid = (top + bottom) / 2;
  for (const c of covers()) {
    if (c.contains(el) || boxOf(c) !== box) continue;
    const r = c.getBoundingClientRect();
    if (x && (r.right <= x.left || r.left >= x.right)) continue;
    if (r.top + r.height / 2 > mid) bottom = Math.min(bottom, r.top);
    else top = Math.max(top, r.bottom);
  }
  return { top, bottom };
}

/** The part of an element that can be seen: nothing scrolled out of the ticket, nothing under its open button. */
function seenRect(el: HTMLElement): Rect {
  const r = rectOf(el);
  const box = boxOf(el);
  if (!(box instanceof HTMLElement)) return r;
  const b = boxRect(box);
  const v = viewOf(el, box, { left: r.x, right: r.x + r.w });
  const x = Math.max(r.x, b.left);
  const y = Math.max(r.y, v.top);
  return { x, y, w: Math.max(0, Math.min(r.x + r.w, b.right) - x), h: Math.max(0, Math.min(r.y + r.h, v.bottom) - y) };
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * Seven steps over the live Trade screen. Shows once per browser, and again from the header's Guide button.
 * A modal dialog keeps the page inert and sits above the phone's ticket sheet.
 */
export function Guide({ ready }: { ready: boolean }) {
  const open = useGuide((s) => s.open);
  const setOpen = useGuide((s) => s.set);
  const [live, setLive] = useState(false);
  const [i, setI] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const dim = useRef<SVGPathElement>(null);
  const ring = useRef<SVGPathElement>(null);
  const holes = useRef<Rect[]>([]);
  const at = useRef<{ x: number; y: number } | null>(null);
  const before = useRef<{ view: 'list' | 'market'; sheet: boolean } | null>(null);
  const step = GUIDE_STEPS[i] ?? GUIDE_STEPS[0]!;
  const last = i === GUIDE_STEPS.length - 1;

  useEffect(() => {
    if (ready) setLive(true);
  }, [ready]);

  // First visit in this browser.
  useEffect(() => {
    if (!live || seen()) return;
    const t = setTimeout(() => setOpen(true), 1200);
    return () => clearTimeout(t);
  }, [live, setOpen]);

  const close = useCallback(() => {
    markSeen();
    if (before.current) useTicket.getState().set(before.current);
    before.current = null;
    holes.current = [];
    at.current = null;
    setI(0);
    setOpen(false);
  }, [setOpen]);

  useEffect(() => {
    const d = dialog.current;
    if (!d || !open || !live) return;
    const t = useTicket.getState();
    before.current = { view: t.view, sheet: t.sheet };
    setI(0);
    d.showModal();
    // The dialog itself takes focus: no ring on a button nobody chose yet. Enter and the arrows still move on.
    d.focus();
    return () => {
      if (d.open) d.close();
    };
  }, [open, live]);

  // Each step: on a phone, show the screen it needs, then bring its element into view.
  useEffect(() => {
    if (!open || !live) return;
    const phone = matchMedia(PHONE).matches;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (phone) useTicket.getState().set(step.mobile);
    const t = setTimeout(
      () => {
        // Scroll what can be scrolled so the step's elements sit in sight: out from under the open button and,
        // on a phone, above the card at the bottom.
        const els = targets(step.id).filter((el) => boxOf(el) !== null);
        if (!els.length) return;
        const main = els.reduce((a, b) => (rectOf(b).y < rectOf(a).y ? b : a));
        const box = boxOf(main) as HTMLElement | Window;
        const group = els.filter((el) => boxOf(el) === box).map(rectOf);
        const span = { top: Math.min(...group.map((q) => q.y)), bottom: Math.max(...group.map((q) => q.y + q.h)) };
        const view = viewOf(main, box);
        if (phone) view.bottom = Math.min(view.bottom, innerHeight - (card.current?.offsetHeight ?? 300) - 28);
        const by = revealBy(span, view);
        if (Math.abs(by) >= 1) box.scrollBy({ top: by, behavior: smooth ? 'smooth' : 'auto' });
      },
      phone ? 380 : 0,
    );
    return () => clearTimeout(t);
  }, [open, live, step]);

  // Follow the elements every frame: they move with scrolling, the sheet and loading data.
  useEffect(() => {
    if (!open || !live) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const c = card.current;
      if (!c) return;
      const k = reduced ? 1 : 1 - Math.exp(-Math.min(now - prev, 64) / 70);
      prev = now;
      const vp = { w: innerWidth, h: innerHeight };
      const size = { w: c.offsetWidth, h: c.offsetHeight };
      const raw = holesFor(targets(step.id).map(seenRect), PAD);
      const goal = placeCard(raw, size, vp, matchMedia(PHONE).matches);
      const p = at.current ? { x: lerp(at.current.x, goal.x, k), y: lerp(at.current.y, goal.y, k) } : goal;
      at.current = p;
      c.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
      const want = clipHoles(raw, { ...goal, ...size }, vp);
      holes.current = want.map((t, j) => {
        const h = holes.current[j];
        return h ? { x: lerp(h.x, t.x, k), y: lerp(h.y, t.y, k), w: lerp(h.w, t.w, k), h: lerp(h.h, t.h, k) } : t;
      });
      const cut = holes.current.map(roundRect).join('');
      dim.current?.setAttribute('d', `M0 0H${vp.w}V${vp.h}H0Z${cut}`);
      ring.current?.setAttribute('d', cut);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, live, step]);

  const next = () => (last ? close() : setI(i + 1));
  const back = () => setI(Math.max(0, i - 1));

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      className={styles.dialog}
      aria-labelledby="guide-title"
      aria-describedby="guide-body"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || (e.key === 'Enter' && e.target === e.currentTarget)) next();
        else if (e.key === 'ArrowLeft') back();
      }}
    >
      <svg className={styles.dim} aria-hidden="true">
        <path ref={dim} fillRule="evenodd" />
        <path ref={ring} className={styles.ring} />
      </svg>
      <div ref={card} className={styles.card}>
        <div className={styles.top}>
          <p className={styles.count}>
            {i + 1} of {GUIDE_STEPS.length}
          </p>
          {!last && (
            <button type="button" className={styles.skip} onClick={close}>
              Skip guide
            </button>
          )}
        </div>
        <div aria-live="polite">
          <h2 id="guide-title" className={styles.title}>
            {step.title}
          </h2>
          <p id="guide-body" className={styles.body}>
            {step.body}
          </p>
          {step.link && (
            <Link href={step.link.href} className={styles.link} onClick={close}>
              {step.link.label}
            </Link>
          )}
        </div>
        <div className={styles.bar} aria-hidden="true">
          {GUIDE_STEPS.map((s, j) => (
            <i key={s.id} data-on={j <= i} />
          ))}
        </div>
        <div className={styles.nav}>
          <button type="button" className={`btn btn-ghost ${styles.btn}`} onClick={back} disabled={i === 0}>
            Back
          </button>
          <button type="button" className={`btn btn-primary ${styles.btn}`} onClick={next}>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
