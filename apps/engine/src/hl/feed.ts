import { loadMarkets, type FetchOpts, type Market } from '@lanx/feeds';
import { errText, log } from '../log';

export interface Tick {
  mark: number;
  oracle: number;
  /** Hourly funding rate. */
  funding: number;
  at: number;
}

/** Every market comes by socket, so the poll only refreshes the list; with no socket it carries the prices. */
const POLL_MS = 10_000;
const POLL_SOCKET_MS = 30_000;
/** Hyperliquid pushes every market within two seconds. A silent socket is a dead one. */
const SILENT_MS = 20_000;

/**
 * Prices. A WebSocket subscription per coin in use, with a slower poll of every market
 * behind it. Markets below the trading filter are included, so a position never loses its price.
 */
export class Feed {
  private ws: WebSocket | null = null;
  private wanted = new Set<string>();
  /** Markets with an open position: their price may never go quiet. */
  private held = new Set<string>();
  private ticks = new Map<string, Tick>();
  private markets = new Map<string, Market>();
  private retry = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private polling: Promise<void> | null = null;
  private polledAt = 0;
  private heardAt = 0;
  wsDownSince: number | null = Date.now();

  constructor(
    private wsUrl: string,
    /** Prices with no socket cannot wait; the list can. */
    private opts: { now: FetchOpts; user: FetchOpts },
  ) {}

  async start(): Promise<void> {
    await this.poll();
    this.timer = setInterval(() => this.look(), POLL_MS);
    this.open();
  }

  private look(): void {
    const now = Date.now();
    if (this.ws && now - this.heardAt > SILENT_MS) this.drop();
    const quiet = [...this.held].some((c) => now - (this.ticks.get(c)?.at ?? 0) > POLL_MS);
    if (this.wsDownSince === null && !quiet && now - this.polledAt < POLL_SOCKET_MS) return;
    void this.poll(quiet).catch((e) => log('warn', 'price poll failed', { err: errText(e) }));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    if (this.ping) clearInterval(this.ping);
    this.ws?.close();
  }

  private async poll(urgent = false): Promise<void> {
    const list = await loadMarkets({ dexes: ['xyz'], minVolume24h: 0, minLeverage: 1 }, this.wsDownSince === null && !urgent ? this.opts.user : this.opts.now);
    const now = Date.now();
    this.polledAt = now;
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
    this.heardAt = Date.now();
    ws.onopen = () => {
      // Too late: another one has taken over.
      if (this.ws !== ws) return ws.close();
      this.retry = 0;
      this.wsDownSince = null;
      this.heardAt = Date.now();
      for (const c of this.wanted) this.send({ method: 'subscribe', subscription: { type: 'activeAssetCtx', coin: c } });
      this.ping = setInterval(() => this.send({ method: 'ping' }), 30_000);
    };
    ws.onmessage = (e) => {
      this.heardAt = Date.now();
      const m = JSON.parse(String(e.data)) as { channel?: string; data?: { coin: string; ctx: { markPx: string; oraclePx: string; funding: string } } };
      if (m.channel !== 'activeAssetCtx' || !m.data?.ctx) return;
      this.ticks.set(m.data.coin, { mark: Number(m.data.ctx.markPx), oracle: Number(m.data.ctx.oraclePx), funding: Number(m.data.ctx.funding), at: Date.now() });
    };
    ws.onclose = () => {
      if (this.ws === ws) this.drop();
    };
    ws.onerror = () => ws.close();
  }

  /** A new socket, without waiting for the old one to say goodbye. */
  private drop(): void {
    const old = this.ws;
    this.ws = null;
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    this.wsDownSince ??= Date.now();
    old?.close();
    if (!this.stopped) setTimeout(() => this.open(), Math.min(15_000, 500 * 2 ** this.retry++));
  }

  private send(o: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }

  /** Keep exactly these coins on the socket; `held` are polled too when the socket says nothing about them. */
  watch(coins: Iterable<string>, held: Set<string> = new Set()): void {
    this.held = held;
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
