import { describe, expect, it } from 'vitest';
import { canonicalize, checkIntent, INTENT_TYPES, intentTypedData, type LanxIntent } from '../src';

const ok: LanxIntent = { action: 'open', coin: 'BTC', dex: '', kind: 'both', strike: '60000', expiry: 1_800_000_000, budget: '50', maxSizeX: '15.1', nonce: '123', deadline: 1060 };

describe('intent', () => {
  it('typed data', () => {
    const t = intentTypedData(ok, 42161);
    expect(t.domain).toEqual({ name: 'Lanx', version: '1', chainId: 42161 });
    expect(t.message.nonce).toBe(123n);
    expect(INTENT_TYPES.LanxIntent.map((f) => f.name)).toEqual(['action', 'coin', 'dex', 'kind', 'strike', 'expiry', 'budget', 'maxSizeX', 'nonce', 'deadline']);
  });
  it('accepts a valid intent', () => {
    expect(checkIntent(ok, 1000, 60)).toBeNull();
    expect(checkIntent({ ...ok, coin: 'xyz:NVDA', dex: 'xyz', action: 'close' }, 1000, 60)).toBeNull();
  });
  it.each([
    [{ action: 'drain' }, 'bad action'],
    [{ kind: 'x' }, 'bad kind'],
    [{ coin: 'BTC/USD' }, 'bad coin'],
    [{ dex: 'xyz' }, 'bad dex'],
    [{ budget: '1e9' }, 'bad number'],
    [{ strike: '-5' }, 'bad number'],
    [{ nonce: 'abc' }, 'bad nonce'],
    [{ expiry: 1.5 }, 'bad time'],
    [{ deadline: 999 }, 'expired'],
    [{ deadline: 1061 }, 'deadline too far'],
  ])('rejects %o', (patch, msg) => {
    expect(checkIntent({ ...ok, ...patch } as LanxIntent, 1000, 60)).toBe(msg);
  });
});

describe('canonical JSON (RFC 8785)', () => {
  it('sorts keys and keeps ES numbers', () => {
    expect(canonicalize({ b: [1, 'x', null, true], a: { d: 1e30, c: 0.1 } })).toBe('{"a":{"c":0.1,"d":1e+30},"b":[1,"x",null,true]}');
    expect(canonicalize('€"')).toBe('"€\\""');
    expect(() => canonicalize(Infinity)).toThrow();
  });
});
