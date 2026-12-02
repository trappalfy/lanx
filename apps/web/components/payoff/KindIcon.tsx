import type { Kind } from '@lanx/core';

/** Line icon of a product, for buttons and cards. */
export function KindIcon({ kind, w = 120, h = 56, className, strokeWidth = 1.5 }: { kind: Kind; w?: number; h?: number; className?: string; strokeWidth?: number }) {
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
