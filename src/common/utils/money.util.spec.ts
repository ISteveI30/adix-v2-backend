import {
  toMoney,
  sumMoney,
  formatMoney,
  isPositiveMoney,
  isNegativeMoney,
} from './money.util';

describe('Money utilities', () => {
  it('should add decimals accurately', () => {
    const result = sumMoney(['0.10', '0.20']);

    expect(formatMoney(result)).toBe('0.30');
  });

  it('should calculate a pending balance', () => {
    const result = toMoney('1200')
      .minus('100')
      .plus('15')
      .minus('300');

    expect(formatMoney(result)).toBe('815.00');
  });

  it('should identify positive amounts', () => {
    expect(isPositiveMoney('10.50')).toBe(true);
    expect(isPositiveMoney('0')).toBe(false);
  });

  it('should identify negative amounts', () => {
    expect(isNegativeMoney('-10.50')).toBe(true);
  });

  it('should reject invalid amounts', () => {
    expect(() => toMoney('abc')).toThrow();
    expect(() => toMoney('NaN')).toThrow();
    expect(() => toMoney('10.555')).toThrow();
    expect(() => toMoney('10000000000')).toThrow();
  });

  it('should format monetary amounts', () => {
    expect(formatMoney('50')).toBe('50.00');
  });
});