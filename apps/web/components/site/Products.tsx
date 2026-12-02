import Link from 'next/link';
import type { Kind } from '@lanx/core';
import { products } from '@/lib/copy';
import { Reveal } from './Reveal';
import styles from './products.module.css';

const KINDS: Kind[] = ['up', 'down', 'both'];

/** The shape of the payoff, drawn large. */
function PayoffLine({ kind }: { kind: Kind }) {
  const w = kind === 'both' ? 420 : 300;
  const h = 150;
  const b = h * 0.78;
  const t = h * 0.14;
  const d = kind === 'up' ? `M0 ${b} L${w * 0.48} ${b} L${w} ${t}` : kind === 'down' ? `M0 ${t} L${w * 0.52} ${b} L${w} ${b}` : `M0 ${t} L${w * 0.5} ${b} L${w} ${t}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={styles.line} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
    </svg>
  );
}

export function Products() {
  return (
    <Reveal className={styles.grid} threshold={0.25}>
      {KINDS.map((k) => (
        <Link key={k} href={`/app?k=${k}`} className={`glass ${styles.card}`} data-kind={k}>
          <PayoffLine kind={k} />
          <h3>{products[k].title}</h3>
          <p>{products[k].text}</p>
        </Link>
      ))}
    </Reveal>
  );
}
