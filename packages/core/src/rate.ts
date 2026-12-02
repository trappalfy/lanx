/** Requests per minute and caller: a bucket that refills evenly. Only in memory, never written anywhere. */
export class RateLimit {
  private seen = new Map<string, { left: number; at: number }>();
  private sweptAt = 0;

  constructor(
    private perMinute: number,
    private maxCallers = 50_000,
  ) {}

  get size(): number {
    return this.seen.size;
  }

  ok(key: string, now = Date.now()): boolean {
    if (now - this.sweptAt >= 60_000 || this.seen.size >= this.maxCallers) this.sweep(now);
    const b = this.seen.get(key) ?? { left: this.perMinute, at: now };
    b.left = Math.min(this.perMinute, b.left + ((now - b.at) * this.perMinute) / 60_000);
    b.at = now;
    this.seen.set(key, b);
    if (b.left < 1) return false;
    b.left -= 1;
    return true;
  }

  private sweep(now: number): void {
    this.sweptAt = now;
    for (const [k, b] of this.seen) if (now - b.at >= 60_000) this.seen.delete(k);
    for (const k of this.seen.keys()) {
      if (this.seen.size < this.maxCallers) break;
      this.seen.delete(k);
    }
  }
}

/** Who is calling. One IPv6 home has a whole /64, so that counts as one. */
export function ipKey(ip: string): string {
  const s = ip.trim().toLowerCase();
  const v4 = s.match(/^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (v4) return v4;
  if (!s.includes(':')) return s;
  const [head = '', tail] = s.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - a.length - b.length);
  const all = [...a, ...Array<string>(zeros).fill('0'), ...b];
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}
