'use client';

/**
 * One shared Hyperliquid WebSocket. Subscriptions are ref-counted, the socket sleeps in
 * background tabs and reconnects with backoff.
 */
type Sub = Record<string, unknown> & { type: string };
type Handler = (data: unknown) => void;

const URL_WS = process.env.NEXT_PUBLIC_HL_WS_URL || 'wss://api.hyperliquid.xyz/ws';
const subs = new Map<string, { sub: Sub; handlers: Set<Handler>; last?: unknown }>();
let ws: WebSocket | null = null;
let retry = 0;
let ping: ReturnType<typeof setInterval> | null = null;
let reconnect: ReturnType<typeof setTimeout> | null = null;

const keyOf = (s: Sub) => JSON.stringify(s);

function matches(sub: Sub, channel: string, data: unknown): boolean {
  if (sub.type !== channel) return false;
  const d = data as { coin?: string; s?: string; i?: string; dex?: string };
  if (channel === 'activeAssetCtx') return d.coin === sub.coin;
  if (channel === 'candle') return d.s === sub.coin && d.i === sub.interval;
  if (channel === 'allMids') return (d.dex ?? '') === ((sub.dex as string | undefined) ?? '');
  return true;
}

function send(o: unknown) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o));
}

function connect() {
  if (ws || subs.size === 0 || (typeof document !== 'undefined' && document.hidden)) return;
  ws = new WebSocket(URL_WS);
  ws.onopen = () => {
    retry = 0;
    for (const { sub } of subs.values()) send({ method: 'subscribe', subscription: sub });
    ping = setInterval(() => send({ method: 'ping' }), 30_000);
  };
  ws.onmessage = (e) => {
    let msg: { channel?: string; data?: unknown };
    try {
      msg = JSON.parse(e.data as string) as typeof msg;
    } catch {
      return;
    }
    if (!msg.channel) return;
    for (const e of subs.values()) {
      if (!matches(e.sub, msg.channel, msg.data)) continue;
      e.last = msg.data;
      for (const h of e.handlers) h(msg.data);
    }
  };
  ws.onclose = () => {
    ws = null;
    if (ping) clearInterval(ping);
    if (subs.size === 0 || document.hidden) return;
    if (reconnect) clearTimeout(reconnect);
    reconnect = setTimeout(connect, Math.min(15_000, 600 * 2 ** retry++));
  };
  ws.onerror = () => ws?.close();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) ws?.close();
    else connect();
  });
}

export function subscribe(sub: Sub, h: Handler): () => void {
  const k = keyOf(sub);
  let e = subs.get(k);
  if (!e) {
    e = { sub, handlers: new Set() };
    subs.set(k, e);
    send({ method: 'subscribe', subscription: sub });
  }
  e.handlers.add(h);
  // Some channels are slow: a new reader starts with what is already known.
  if (e.last !== undefined) h(e.last);
  connect();
  return () => {
    e.handlers.delete(h);
    if (e.handlers.size === 0 && subs.get(k) === e) {
      subs.delete(k);
      send({ method: 'unsubscribe', subscription: sub });
    }
  };
}
