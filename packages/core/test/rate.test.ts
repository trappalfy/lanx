import { describe, expect, it } from 'vitest';
import { RateLimit, ipKey } from '../src/rate';

describe('RateLimit', () => {
  it('lets a burst of the size through, then refuses', () => {
    const r = new RateLimit(60);
    for (let n = 0; n < 60; n++) expect(r.ok('a', 0)).toBe(true);
    expect(r.ok('a', 0)).toBe(false);
    expect(r.ok('b', 0)).toBe(true);
  });

  it('refills evenly over the minute and never above the size', () => {
    const r = new RateLimit(60);
    for (let n = 0; n < 60; n++) r.ok('a', 0);
    expect(r.ok('a', 900)).toBe(false);
    expect(r.ok('a', 2000)).toBe(true);
    for (let n = 0; n < 60; n++) expect(r.ok('a', 10 * 60_000)).toBe(true);
    expect(r.ok('a', 10 * 60_000)).toBe(false);
  });

  it('refused requests do not push the moment further away', () => {
    const r = new RateLimit(60);
    for (let n = 0; n < 60; n++) r.ok('a', 0);
    for (let n = 0; n < 1000; n++) r.ok('a', 500);
    expect(r.ok('a', 1100)).toBe(true);
  });

  it('forgets who went quiet, and holds only so many', () => {
    const r = new RateLimit(60, 100);
    for (let n = 0; n < 100; n++) r.ok(`k${n}`, 0);
    r.ok('new', 61_000);
    expect(r.size).toBe(1);
    for (let n = 0; n < 500; n++) r.ok(`z${n}`, 61_000);
    expect(r.size).toBeLessThanOrEqual(100);
  });
});

describe('ipKey', () => {
  it('an IPv6 home is one caller, whatever address in its /64 is used', () => {
    expect(ipKey('2001:db8:1:2:aaaa::1')).toBe(ipKey('2001:db8:1:2:ffff:1:2:3'));
    expect(ipKey('2001:db8:1:2::1')).toBe(ipKey('2001:0db8:0001:0002::9'));
    expect(ipKey('2001:db8:1:3::1')).not.toBe(ipKey('2001:db8:1:2::1'));
    expect(ipKey('2001:db8::1')).toBe(ipKey('2001:db8:0:0:5::1'));
  });

  it('IPv4 as it is, also when written as IPv6', () => {
    expect(ipKey('203.0.113.9')).toBe('203.0.113.9');
    expect(ipKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });
});
