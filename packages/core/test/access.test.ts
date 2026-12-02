import { describe, expect, it } from 'vitest';
import { configFromEnv, isAllowed, networkOf, parseAllowlist, USDC_TOKEN } from '../src';

const A = '0x00000000000000000000000000000000000000Aa';

describe('allowlist', () => {
  it('an empty list lets everyone in', () => {
    expect(isAllowed(parseAllowlist(undefined), A)).toBe(true);
    expect(isAllowed(parseAllowlist('  '), A)).toBe(true);
  });
  it('a list lets in only its own addresses, in any letter case', () => {
    const list = parseAllowlist(` ${A.toLowerCase()} , 0x00000000000000000000000000000000000000bb`);
    expect(isAllowed(list, A)).toBe(true);
    expect(isAllowed(list, '0x00000000000000000000000000000000000000cc')).toBe(false);
  });
  it('a typo stops the start instead of opening the door', () => {
    expect(() => parseAllowlist('0x123')).toThrow('ALLOWED_ADDRESSES');
    expect(() => parseAllowlist(',')).toThrow('ALLOWED_ADDRESSES');
  });
});

describe('network', () => {
  it('follows the address of the API', () => {
    expect(networkOf('https://api.hyperliquid.xyz')).toBe('Mainnet');
    expect(networkOf('https://api.hyperliquid-testnet.xyz')).toBe('Testnet');
    expect(networkOf('http://127.0.0.1:9000')).toBe('Mainnet');
  });
  it('is not fooled by the path', () => expect(networkOf('https://api.hyperliquid.xyz/hyperliquid-testnet.xyz')).toBe('Mainnet'));
  it('has its own USDC', () => expect(USDC_TOKEN.Testnet).not.toBe(USDC_TOKEN.Mainnet));
});

describe('volume floor', () => {
  it('is two million unless set', () => {
    expect(configFromEnv({}).minVolume24h).toBe(2_000_000);
    expect(configFromEnv({ MIN_VOLUME_24H: '50000' }).minVolume24h).toBe(50_000);
  });
});
