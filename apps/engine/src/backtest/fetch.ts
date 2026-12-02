/** Downloads 1m candles (Binance USD-M), hourly funding (Hyperliquid) and DVOL (Deribit). Read-only. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { BT_MARKETS, DATA_DIR, FROM, TO } from './markets';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(url, init);
    if (r.ok) return r.json();
    await sleep(2000 * (i + 1));
  }
  throw new Error(`failed: ${url}`);
}

async function candles(symbol: string): Promise<Float64Array> {
  const n = (TO - FROM) / 60_000;
  const out = new Float64Array(n * 4).fill(NaN);
  for (let t = FROM; t < TO; ) {
    const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1m&startTime=${t}&endTime=${TO - 1}&limit=1500`;
    const rows = (await getJson(url)) as [number, string, string, string, string][];
    if (rows.length === 0) break;
    for (const r of rows) {
      const k = (r[0] - FROM) / 60_000;
      out.set([+r[1], +r[2], +r[3], +r[4]], k * 4);
    }
    t = (rows[rows.length - 1] as unknown as [number])[0] + 60_000;
    await sleep(260);
  }
  // Carry the last close over gaps.
  let last = NaN;
  for (let k = 0; k < n; k++) {
    if (Number.isNaN(out[k * 4 + 3] as number)) out.set([last, last, last, last], k * 4);
    last = out[k * 4 + 3] as number;
  }
  return out;
}

async function funding(coin: string): Promise<[number, number][]> {
  const out: [number, number][] = [];
  for (let t = FROM; t < TO; ) {
    const rows = (await getJson('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'fundingHistory', coin, startTime: t, endTime: TO }),
    })) as { time: number; fundingRate: string }[];
    if (rows.length === 0) break;
    for (const r of rows) out.push([r.time, +r.fundingRate]);
    t = (rows[rows.length - 1] as { time: number }).time + 1;
    await sleep(2500);
  }
  return out;
}

async function dvol(cur: string): Promise<[number, number][]> {
  const out: [number, number][] = [];
  let end = TO;
  while (end > FROM) {
    const j = (await getJson(
      `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=${cur}&start_timestamp=${FROM}&end_timestamp=${end}&resolution=3600`,
    )) as { result: { data: number[][]; continuation: number | null } };
    for (const d of j.result.data) out.push([d[0] as number, (d[4] as number) / 100]);
    if (!j.result.continuation || j.result.continuation >= end) break;
    end = j.result.continuation;
    await sleep(300);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

mkdirSync(DATA_DIR, { recursive: true });
for (const [name, m] of Object.entries(BT_MARKETS)) {
  const f = `${DATA_DIR}${name}.f64`;
  if (!existsSync(f)) {
    const c = await candles(m.proxy);
    writeFileSync(f, Buffer.from(c.buffer));
    console.log(name, 'candles', c.length / 4, 'missing head', c.findIndex((x) => !Number.isNaN(x)) / 4);
  }
  const ff = `${DATA_DIR}${name}.funding.json`;
  if (!existsSync(ff)) {
    const x = await funding(m.spec.coin);
    writeFileSync(ff, JSON.stringify(x));
    console.log(name, 'funding', x.length);
  }
  if (m.dvol) {
    const fd = `${DATA_DIR}${name}.dvol.json`;
    if (!existsSync(fd)) {
      const x = await dvol(m.dvol);
      writeFileSync(fd, JSON.stringify(x));
      console.log(name, 'dvol', x.length);
    }
  }
}
console.log('done');
