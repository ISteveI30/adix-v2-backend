import { BadRequestException, ConflictException } from '@nestjs/common';

import { validateReconciliationRange } from './attendance-reconciliation.util';

describe('validateReconciliationRange', () => {
  const today = new Date('2026-12-14T00:00:00.000Z');

  const controlStartDate = '2026-11-01';

  it('permite consultar un intervalo histórico válido', () => {
    const result = validateReconciliationRange('2026-12-01', '2026-12-10', controlStartDate, today);

    expect(result.from).toEqual(new Date('2026-12-01T00:00:00.000Z'));

    expect(result.to).toEqual(new Date('2026-12-10T00:00:00.000Z'));

    expect(result.days).toBe(10);
  });

  it('permite consultar un solo día', () => {
    const result = validateReconciliationRange('2026-12-10', '2026-12-10', controlStartDate, today);

    expect(result.days).toBe(1);
  });

  it('permite consultar el día anterior', () => {
    const result = validateReconciliationRange('2026-12-13', '2026-12-13', controlStartDate, today);

    expect(result.days).toBe(1);
  });

  it('permite consultar exactamente 31 días', () => {
    const result = validateReconciliationRange('2026-11-01', '2026-12-01', controlStartDate, today);

    expect(result.days).toBe(31);
  });

  it('rechaza intervalos mayores a 31 días', () => {
    expect(() =>
      validateReconciliationRange('2026-11-01', '2026-12-02', controlStartDate, today),
    ).toThrow(BadRequestException);
  });

  it('rechaza intervalos invertidos', () => {
    expect(() =>
      validateReconciliationRange('2026-12-10', '2026-12-01', controlStartDate, today),
    ).toThrow(BadRequestException);
  });

  it('rechaza incluir el día actual', () => {
    expect(() =>
      validateReconciliationRange('2026-12-10', '2026-12-14', controlStartDate, today),
    ).toThrow(BadRequestException);
  });

  it('rechaza incluir fechas futuras', () => {
    expect(() =>
      validateReconciliationRange('2026-12-10', '2026-12-15', controlStartDate, today),
    ).toThrow(BadRequestException);
  });

  it('rechaza fechas anteriores al inicio del control', () => {
    expect(() =>
      validateReconciliationRange('2026-10-31', '2026-11-05', controlStartDate, today),
    ).toThrow(ConflictException);
  });

  it('permite consultar la fecha de inicio del control', () => {
    const result = validateReconciliationRange('2026-11-01', '2026-11-01', controlStartDate, today);

    expect(result.days).toBe(1);
  });

  it('rechaza fechas de calendario inválidas', () => {
    expect(() =>
      validateReconciliationRange('2026-02-30', '2026-03-01', '2026-01-01', today),
    ).toThrow();
  });

  it('rechaza una fecha de inicio de control inválida', () => {
    expect(() =>
      validateReconciliationRange('2026-12-01', '2026-12-10', 'fecha-invalida', today),
    ).toThrow();
  });
});
