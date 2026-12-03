import Link from 'next/link';
import type { Kind } from '@lanx/core';
import { products } from '@/lib/copy';
import { PayoffRays } from '@/components/payoff/PayoffRays';
import { productDemo } from './productDemo';
import { Reveal } from './Reveal';
import styles from './products.module.css';

const KINDS: Kind[] = ['up', 'down', 'both'];

export function Products() {
  return (
    <Reveal className={styles.grid} threshold={0.25}>
      {KINDS.map((k) => (
        <Link key={k} href={`/app?k=${k}`} className={`glass ${styles.card}`} data-kind={k}>
          <PayoffRays {...productDemo(k)} className={styles.rays} />
          <h3>{products[k].title}</h3>
          <p>{products[k].text}</p>
        </Link>
      ))}
    </Reveal>
  );
}
