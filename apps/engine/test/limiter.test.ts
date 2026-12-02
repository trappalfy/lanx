import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { Limiter, type Priority } from '../src/hl/limiter';

beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => void vi.useRealTimers());

const tag = (l: Limiter, out: string[], name: string, w: number, p: Priority) => l.take(w, p).then(() => void out.push(name));
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('limiter', () => {
  it('lets a request through at once while there is room', async () => {
    const l = new Limiter(100);
    await l.take(60, 'now');
    await l.take(40, 'now');
    expect(l.used()).toBe(100);
  });

  it('holds what is over the limit until the minute has passed', async () => {
    const l = new Limiter(100);
    const out: string[] = [];
    await l.take(100, 'now');
    void tag(l, out, 'a', 10, 'now');
    await vi.advanceTimersByTimeAsync(55_000);
    expect(out).toEqual([]);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(out).toEqual(['a']);
  });

  it('never goes over the limit in any minute', async () => {
    const l = new Limiter(100);
    let max = 0;
    for (let n = 0; n < 50; n++) void l.take(13, n % 2 ? 'now' : 'later').then(() => (max = Math.max(max, l.used())));
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(max).toBeLessThanOrEqual(100);
    expect(l.waiting()).toBe(0);
  });

  it('a routine look never holds up what protects a position', async () => {
    const l = new Limiter(1000);
    const out: string[] = [];
    for (let n = 0; n < 100; n++) void l.take(26, 'soon');
    await flush();
    void tag(l, out, 'close', 1, 'now');
    await flush();
    expect(out).toEqual(['close']);
  });

  it('background work leaves room for the rest', async () => {
    const l = new Limiter(100);
    const out: string[] = [];
    for (let n = 0; n < 10; n++) void tag(l, out, 'later', 10, 'later');
    await flush();
    expect(out).toHaveLength(5);
    for (let n = 0; n < 10; n++) void tag(l, out, 'user', 10, 'user');
    await flush();
    expect(out.filter((x) => x === 'user')).toHaveLength(2);
    void tag(l, out, 'now', 25, 'now');
    await flush();
    expect(out).toContain('now');
  });

  it('serves what matters first when room comes back', async () => {
    const l = new Limiter(100);
    const out: string[] = [];
    await l.take(100, 'now');
    void tag(l, out, 'later', 50, 'later');
    void tag(l, out, 'user', 50, 'user');
    void tag(l, out, 'now', 50, 'now');
    await vi.advanceTimersByTimeAsync(62_000);
    expect(out[0]).toBe('now');
    await vi.advanceTimersByTimeAsync(200_000);
    expect(out).toEqual(['now', 'user', 'later']);
  });

  it('a refusal by Hyperliquid stops everything for a while and is counted', async () => {
    const l = new Limiter(100);
    const out: string[] = [];
    l.refused();
    void tag(l, out, 'a', 1, 'now');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(out).toEqual([]);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(out).toEqual(['a']);
    expect(l.refusals(60_000)).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.refusals(60_000)).toBe(0);
  });

  it('a request larger than its share still goes when the line is empty', async () => {
    const l = new Limiter(100);
    await l.take(70, 'later');
    expect(l.used()).toBe(70);
  });

  it('counts what a long answer cost on top', async () => {
    const l = new Limiter(100);
    l.at('now').add(30);
    expect(l.used()).toBe(30);
  });

  it('knows how long urgent work has been waiting', async () => {
    const l = new Limiter(100);
    await l.take(100, 'now');
    void l.take(10, 'now');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(l.longestWait()).toBeGreaterThanOrEqual(20_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.longestWait()).toBe(0);
  });
});
