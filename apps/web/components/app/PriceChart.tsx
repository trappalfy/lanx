'use client';

import { useEffect, useRef, useState } from 'react';
import { CandlestickSeries, ColorType, createChart, LineSeries, LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts';
import { loadCandles } from '@lanx/feeds';
import { subscribe } from '@/lib/client/hlws';
import styles from './priceChart.module.css';

const INTERVALS = ['15m', '1h', '4h', '1d'] as const;
type Interval = (typeof INTERVALS)[number];
const SEC: Record<Interval, number> = { '15m': 900, '1h': 3600, '4h': 14_400, '1d': 86_400 };
const PAST = 500;

interface Props {
  coin: string;
  decimals: number;
  strike: number | null;
  breakevens: number[];
  expiry: number | null;
  expiryId: string;
  /** Price picked on the payoff chart. */
  probe: number | null;
}

export function PriceChart({ coin, decimals, strike, breakevens, expiry, expiryId, probe }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const future = useRef<ISeriesApi<'Line'> | null>(null);
  const lastBar = useRef<number>(0);
  const bars = useRef(0);
  const [iv, setIv] = useState<Interval>('1h');
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const expiryBar = useRef<number | null>(null);
  const rangeKey = useRef('');

  const placeExpiry = useRef(() => {});

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: 'rgba(246,254,253,0.6)', fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
      grid: { vertLines: { color: 'rgba(151,252,228,0.05)' }, horzLines: { color: 'rgba(151,252,228,0.05)' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: 'rgba(151,252,228,0.35)', labelBackgroundColor: '#0f3933' }, horzLine: { color: 'rgba(151,252,228,0.35)', labelBackgroundColor: '#0f3933' } },
    });
    const s = c.addSeries(CandlestickSeries, {
      upColor: '#20A97F', downColor: '#ED7088', wickUpColor: '#20A97F', wickDownColor: '#ED7088', borderVisible: false,
    });
    const f = c.addSeries(LineSeries, { visible: true, color: 'transparent', lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    chart.current = c;
    series.current = s;
    future.current = f;
    const place = () => {
      const l = line.current;
      const e = expiryBar.current;
      if (!l || e === null) return;
      const x = c.timeScale().timeToCoordinate(e as UTCTimestamp);
      const w = c.timeScale().width();
      if (x === null || x < 0 || x > w) l.style.display = 'none';
      else {
        l.style.display = 'block';
        l.style.transform = `translateX(${Math.round(x)}px)`;
      }
    };
    placeExpiry.current = place;
    c.timeScale().subscribeVisibleLogicalRangeChange(place);
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
      future.current = null;
    };
  }, []);

  useEffect(() => {
    series.current?.applyOptions({ priceFormat: { type: 'price', precision: decimals, minMove: 10 ** -decimals } });
  }, [decimals]);

  // Candles for the market and interval, then live updates of the last one.
  useEffect(() => {
    let dead = false;
    setState('loading');
    series.current?.setData([]);
    future.current?.setData([]);
    const now = Date.now();
    loadCandles(coin, iv, now - PAST * SEC[iv] * 1000, now)
      .then((rows) => {
        if (dead || !series.current || !chart.current) return;
        series.current.setData(rows.map((r) => ({ time: (r.t / 1000) as UTCTimestamp, open: r.o, high: r.h, low: r.l, close: r.c })));
        bars.current = rows.length;
        rangeKey.current = '';
        const last = rows[rows.length - 1];
        lastBar.current = last ? last.t / 1000 : Math.floor(now / 1000 / SEC[iv]) * SEC[iv];
        setState('ok');
      })
      .catch(() => {
        if (!dead) setState('error');
      });
    const off = subscribe({ type: 'candle', coin, interval: iv }, (d) => {
      const k = d as { t: number; o: string; h: string; l: string; c: string };
      const t = k.t / 1000;
      if (t < lastBar.current || !series.current) return;
      lastBar.current = t;
      series.current.update({ time: t as UTCTimestamp, open: +k.o, high: +k.h, low: +k.l, close: +k.c });
    });
    return () => {
      dead = true;
      off();
    };
  }, [coin, iv]);

  // Empty bars up to the expiry give its vertical line a place on the axis.
  useEffect(() => {
    const c = chart.current;
    if (!c || !future.current || state !== 'ok') return;
    const step = SEC[iv];
    const exp = expiry === null ? null : expiry / 1000;
    const n = exp === null ? 8 : Math.max(8, Math.min(400, Math.ceil((exp - lastBar.current) / step) + 3));
    const pts = Array.from({ length: n }, (_, i) => ({ time: (lastBar.current + step * (i + 1)) as UTCTimestamp }));
    future.current.setData(pts);
    // The line sits on the bar that contains the expiry.
    expiryBar.current = exp === null ? null : lastBar.current + Math.ceil((exp - lastBar.current) / step) * step;
    // Move the view only when something was picked, not on every tick of the rolling expiry.
    const key = `${coin}|${iv}|${expiryId}|${exp === null}`;
    if (rangeKey.current !== key) {
      rangeKey.current = key;
      const ahead = Math.min(n, 180);
      c.timeScale().setVisibleLogicalRange({ from: bars.current - Math.max(90, ahead * 1.15), to: bars.current + ahead });
    }
    placeExpiry.current();
  }, [expiry, expiryId, iv, state, coin]);

  // Strike and breakevens.
  const beKey = breakevens.map((b) => b.toPrecision(6)).join(',');
  useEffect(() => {
    const s = series.current;
    if (!s || state !== 'ok') return;
    const lines: IPriceLine[] = [];
    if (strike !== null)
      lines.push(s.createPriceLine({ price: strike, color: 'rgba(246,254,253,0.75)', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: 'Strike' }));
    for (const b of breakevens)
      lines.push(s.createPriceLine({ price: b, color: '#97FCE4', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'Breakeven' }));
    return () => {
      for (const l of lines) {
        try {
          s.removePriceLine(l);
        } catch {
          // The chart was removed first.
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strike, beKey, state]);

  useEffect(() => {
    const s = series.current;
    if (!s || probe === null || state !== 'ok') return;
    const l = s.createPriceLine({ price: probe, color: '#F6FEFD', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: '' });
    return () => {
      try {
        s.removePriceLine(l);
      } catch {
        // The chart was removed first.
      }
    };
  }, [probe, state]);

  return (
    <div className={styles.wrap}>
      <div className={styles.tabs} role="group" aria-label="Candle interval">
        {INTERVALS.map((i) => (
          <button key={i} type="button" aria-pressed={iv === i} onClick={() => setIv(i)}>
            {i}
          </button>
        ))}
      </div>
      <div className={styles.canvas}>
        <div ref={host} className={styles.host} />
        <div ref={line} className={styles.exp} aria-hidden="true">
          <span>expiry</span>
        </div>
        {state === 'loading' && <p className={styles.note}>Loading chart</p>}
        {state === 'error' && <p className={styles.note}>Hyperliquid did not send candles. Pick another interval to retry.</p>}
      </div>
    </div>
  );
}
