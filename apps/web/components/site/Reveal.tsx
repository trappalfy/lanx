'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

/** Marks its element `data-in` once, when it enters the view. CSS decides what that draws. */
export function Reveal({ children, className, style, threshold = 0.35 }: { children: ReactNode; className?: string; style?: CSSProperties; threshold?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          el.dataset.in = 'true';
          io.disconnect();
        }
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return (
    <div ref={ref} className={className} style={style}>
      {children}
    </div>
  );
}
