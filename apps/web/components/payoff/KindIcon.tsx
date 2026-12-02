import type { Kind } from '@lanx/core';

const PATH: Record<Kind, string> = {
  up: 'M8 13V3M4 7l4-4 4 4',
  down: 'M8 3v10M4 9l4 4 4-4',
  both: 'M5 13V3M2 6l3-3 3 3M11 3v10M8 10l3 3 3-3',
};

/** Arrow of an option type. Takes the color of the text next to it. */
export function KindIcon({ kind, className }: { kind: Kind; className?: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={PATH[kind]} />
    </svg>
  );
}
