import { loadMarkets, type Market } from '@lanx/feeds';
import { errText, log } from '../log';

export interface Tick {
  mark: number;
  oracle: number;
  /** Hourly funding rate. */
  funding: number;
  at: number;
}

const POLL_MS = 10_000;

/**
 * Prices. A WebSocket subscription per coin in use, with a slower poll of every market
 * behind it. Markets below the trading filter are included, so a position never loses its price.
 */
export class Feed {
  private ws: WebSocket | null = null;
  private wanted = new Set<string>();
  private ticks = new Map<string, Tick>();
  private markets = new Map<string, Market>();
  private retry = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private polling: Promise<void> | null = null;
  wsDownSince: number | null = Date.now();

  constructor(
    private wsUrl: string,
    private apiUrl: string,
  ) {}

  async start(): Promise<void> {
    await this.poll();
    this.timer = setInterval(() => void this.poll().catch((e) => log('warn', 'price poll failed', { err: errText(e) })), POLL_MS);
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.ping) clearInterval(this.ping);
    this.ws?.close();
  }

  private async poll(): Promise<void> {
    const list = await loadMarkets({ dexes: ['xyz'], minVolume24h: 0, minLeverage: 1 }, { baseUrl: this.apiUrl });
    const now = Date.now();
    for (const m of list) {
      this.markets.set(m.coin, m);
      const t = this.ticks.get(m.coin);
      // The socket wins while it is fresh.
      if (!t || now - t.at > POLL_MS / 2) this.ticks.set(m.coin, { mark: m.mark, oracle: m.oracle, funding: m.funding, at: now });
    }
  }

  private open(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.wsDownSince = null;
      for (const c of this.wanted) this.send({ method: 'subscribe', subscription: { type: 'activeAssetCtx', coin: c } });
      this.ping = setInterval(() => this.send({ method: 'ping' }), 30_000);
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { channel?: string; data?: { coin: string; ctx: { markPx: string; oraclePx: string; funding: string } } };
      if (m.channel !== 'activeAssetCtx' || !m.data?.ctx) return;
      this.ticks.set(m.data.coin, { mark: Number(m.data.ctx.markPx), oracle: Number(m.data.ctx.oraclePx), funding: Number(m.data.ctx.funding), at: Date.now() });
    };
    ws.onclose = () => {
      if (this.ping) clearInterval(this.ping);
      this.ping = null;
      this.wsDownSince ??= Date.now();
      if (!this.stopped) setTimeout(() => this.open(), Math.min(15_000, 500 * 2 ** this.retry++));
    };
    ws.onerror = () => ws.close();
  }

  private send(o: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }

  /** Keep exactly these coins on the socket. */
  watch(coins: Iterable<string>): void {
    const next = new Set(coins);
    for (const c of next) if (!this.wanted.has(c)) this.send({ method: 'subscribe', subscription: { type: 'activeAssetCtx', coin: c } });
    for (const c of this.wanted) if (!next.has(c)) this.send({ method: 'unsubscribe', subscription: { type: 'activeAssetCtx', coin: c } });
    this.wanted = next;
  }

  /** A price no older than `maxAge`; asks for a new one when needed. */
  async fresh(coin: string, maxAge: number): Promise<Tick | undefined> {
    const t = this.ticks.get(coin);
    if (t && Date.now() - t.at <= maxAge) return t;
    this.polling ??= this.poll().finally(() => {
      this.polling = null;
    });
    await this.polling.catch((e: unknown) => log('warn', 'price poll failed', { err: errText(e) }));
    return this.ticks.get(coin);
  }

  market(coin: string): Market | undefined {
    return this.markets.get(coin);
  }

  all(): Market[] {
    return [...this.markets.values()];
  }

  tick(coin: string): Tick | undefined {
    return this.ticks.get(coin);
  }
}
