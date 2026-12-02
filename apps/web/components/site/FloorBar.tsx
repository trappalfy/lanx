import { Reveal } from './Reveal';
import styles from './floorBar.module.css';

const marks = [
  { at: 70, what: 'Resized to what is left' },
  { at: 90, what: 'Resized again' },
  { at: 97, what: 'Closed' },
];

/** A budget filling up, with the three levels the engine acts on. */
export function FloorBar() {
  return (
    <Reveal className={styles.wrap} threshold={0.5}>
      <div className={styles.bar} aria-hidden="true">
        <span className={styles.fill} />
        {marks.map((m) => (
          <i key={m.at} style={{ left: `${m.at}%` }} />
        ))}
      </div>
      <dl className={styles.list}>
        {marks.map((m) => (
          <div key={m.at}>
            <dt>{m.what}</dt>
            <dd>
              {m.at}
              <small>%</small>
            </dd>
          </div>
        ))}
      </dl>
    </Reveal>
  );
}
