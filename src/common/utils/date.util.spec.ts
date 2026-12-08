import {
  parseDateOnly,
  formatDateOnly,
  getLocalDate,
  addDays,
  differenceInDays,
} from './date.util';

describe('Date utilities', () => {
  it('should parse a valid calendar date', () => {
    const date = parseDateOnly('2026-12-08');

    expect(formatDateOnly(date)).toBe('2026-12-08');
  });

  it('should reject an invalid date', () => {
    expect(() => {
      parseDateOnly('2026-02-30');
    }).toThrow();
  });

  it('should return the date in Peru', () => {
    const date = new Date(
      '2026-12-09T03:30:00.000Z',
    );

    expect(getLocalDate(date)).toBe('2026-12-08');
  });

  it('should add calendar days', () => {
    const date = parseDateOnly('2026-12-08');

    expect(
      formatDateOnly(addDays(date, 5)),
    ).toBe('2026-12-13');
  });

  it('should calculate the difference in days', () => {
    const start = parseDateOnly('2026-12-08');
    const end = parseDateOnly('2026-12-18');

    expect(differenceInDays(start, end)).toBe(10);
  });
});