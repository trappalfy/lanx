import { errText, log } from './log';

const QUIET_MS = 10 * 60_000;
const last = new Map<string, number>();

/** Telegram and Discord both accept a JSON webhook; the same key is sent at most every 10 minutes. */
export function makeAlerts(webhook: string | null) {
  return async function alert(key: string, text: string): Promise<void> {
    const now = Date.now();
    if (now - (last.get(key) ?? 0) < QUIET_MS) return;
    last.set(key, now);
    log('warn', 'alert', { key, text });
    if (!webhook) return;
    try {
      await fetch(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: `Lanx engine: ${text}`, text: `Lanx engine: ${text}` }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      log('warn', 'alert not delivered', { err: errText(e) });
    }
  };
}

export type Alert = ReturnType<typeof makeAlerts>;
