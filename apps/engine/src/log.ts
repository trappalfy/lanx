/** One line per event. Callers pass plain facts: never keys, never signatures. */
type Level = 'info' | 'warn' | 'error';

export function log(level: Level, msg: string, data: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...data });
  if (level === 'error') console.error(line);
  else console.log(line);
}

export const errText = (e: unknown): string => {
  const s = e instanceof Error ? e.message : String(e);
  // A 32-byte hex string in an error is never worth printing.
  return s.replace(/0x[0-9a-fA-F]{64,}/g, '0x[redacted]').slice(0, 400);
};
