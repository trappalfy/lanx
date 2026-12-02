import { describe, expect, it } from 'vitest';
import { countdown, DAY_MS, expiryChoices, lastFriday, quarterlies } from '../src';

const iso = (t: number) => new Date(t).toISOString();

describe('expiries', () => {
  it('last Fridays at 08:00 UTC', () => {
    expect(iso(lastFriday(2026, 11))).toBe('2026-12-25T08:00:00.000Z');
    expect(iso(lastFriday(2027, 2))).toBe('2027-03-26T08:00:00.000Z');
    expect(iso(lastFriday(2027, 9))).toBe('2027-10-29T08:00:00.000Z');
  });
  it('next quarterlies roll over the year', () => {
    const now = Date.UTC(2026, 11, 2);
    expect(quarterlies(now, 3).map(iso)).toEqual([
      '2026-12-25T08:00:00.000Z',
      '2027-03-26T08:00:00.000Z',
      '2027-06-25T08:00:00.000Z',
    ]);
  });
  it('choices stop at the key expiry and skip a quarterly that is too close', () => {
    const now = Date.UTC(2026, 11, 2, 10, 0, 30);
    const c = expiryChoices(now, [1, 3, 7, 14, 30], now + 87 * DAY_MS);
    expect(c.map((x) => x.label)).toEqual(['1d', '3d', '7d', '14d', '30d', '25 Dec']);
    expect(c[0]!.ts).toBe(Date.UTC(2026, 11, 3, 10, 1, 0));
    const near = expiryChoices(Date.UTC(2026, 11, 24, 20), [1, 30], Date.UTC(2026, 11, 27));
    expect(near.map((x) => x.label)).toEqual(['1d']);
  });
  it('countdown', () => {
    expect(countdown(0, 0)).toBe('now');
    expect(countdown(0, 30_000)).toBe('1m');
    expect(countdown(0, 45 * 60_000)).toBe('45m');
    expect(countdown(0, 3 * 3_600_000 + 12 * 60_000)).toBe('3h 12m');
    expect(countdown(0, 6 * DAY_MS + 4 * 3_600_000)).toBe('6d 4h');
  });
});
