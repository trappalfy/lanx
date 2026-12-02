import { describe, expect, it } from 'vitest';
import { assetId, iocPx, lotSize, roundPx, roundSz, wire } from '../src';

describe('Hyperliquid number rules', () => {
  it('prices: 5 significant figures, 6 - szDecimals decimals, integers always fine', () => {
    expect(roundPx(1234.56, 2)).toBe(1234.6);
    expect(roundPx(0.0012345, 0)).toBe(0.001235);
    expect(roundPx(0.012345, 1)).toBe(0.01235);
    expect(roundPx(123456.7, 5)).toBe(123457);
    expect(roundPx(59613.2, 5, 'up')).toBe(59614);
    expect(roundPx(59613.9, 5, 'down')).toBe(59613);
    expect(roundPx(66.2584, 2)).toBe(66.258);
    expect(roundPx(0, 2)).toBe(0);
    expect(roundPx(-1, 2)).toBe(0);
  });
  it('sizes round toward zero', () => {
    expect(roundSz(1.0019, 3)).toBe(1.001);
    expect(roundSz(-1.0019, 3)).toBe(-1.001);
    expect(roundSz(0.3, 1)).toBe(0.3);
    expect(roundSz(0.29999999999999993, 1)).toBe(0.3);
    expect(roundSz(1.5, 0, 'up')).toBe(2);
  });
  it('lot, wire, ids', () => {
    expect(lotSize(3)).toBeCloseTo(0.001, 15);
    expect(wire(1.5)).toBe('1.5');
    expect(wire(100)).toBe('100');
    expect(wire(0.00001)).toBe('0.00001');
    expect(wire(-0)).toBe('0');
    expect(() => wire(NaN)).toThrow();
    expect(assetId(0)).toBe(0);
    expect(assetId(2, 1)).toBe(110_002);
  });
  it('aggressive IOC prices', () => {
    expect(iocPx(100, true, 0.003, 2)).toBe(100.3);
    expect(iocPx(100, false, 0.003, 2)).toBe(99.7);
    expect(iocPx(59613.2, true, 0.003, 5)).toBe(59793);
    expect(iocPx(59613.2, false, 0.003, 5)).toBe(59434);
  });
});
