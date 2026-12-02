import { log } from './log';

const QUIET_MS = 10 * 60_000;
/** Messages in ten minutes; the rest are counted. */
const MAX = 10;

/** The address holds a token, so a malformed one is not printed and ends nothing. */
function parse(webhook: string | null): URL | null {
  if (!webhook) return null;
  try {
    return new URL(webhook);
  } catch {
    log('warn', 'ALERT_WEBHOOK_URL is not an address: alerts go to the log only');
    return null;
  }
}

/** Telegram and Discord both accept a JSON webhook; the same key is sent at most every 10 minutes. */
export function makeAlerts(webhook: string | null) {
  const last = new Map<string, number>();
  const url = parse(webhook);
  const chat = url?.searchParams.get('chat_id') ?? null;
  let sent: number[] = [];
  let held = 0;

  async function send(text: string): Promise<void> {
    if (!url) return;
    const line = `Lanx engine: ${text}`;
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: line, text: line, ...(chat ? { chat_id: chat } : {}) }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) log('warn', 'alert not delivered', { status: r.status });
    } catch {
      // The address holds a token, so the error is not printed.
      log('warn', 'alert not delivered');
    }
  }

  return async function alert(key: string, text: string): Promise<void> {
    const now = Date.now();
    if (now - (last.get(key) ?? 0) < QUIET_MS) return;
    if (last.size > 5000) last.clear();
    last.set(key, now);
    log('warn', 'alert', { key, text });
    sent = sent.filter((t) => now - t < QUIET_MS);
    if (sent.length >= MAX) {
      held++;
      return;
    }
    sent.push(now);
    const more = held;
    held = 0;
    await send(more > 0 ? `${text} (and ${more} more since the last message, see the log)` : text);
  };
}

export type Alert = ReturnType<typeof makeAlerts>;
