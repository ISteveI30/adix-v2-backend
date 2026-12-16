import { BadRequestException, ConflictException } from '@nestjs/common';

import {
  validateHistoricalStability,
  resolveRegularizationEntry,
} from './attendance-regularization.util';

describe('validateHistoricalStability', () => {
  const attendanceDate = new Date('2026-12-12T00:00:00.000Z');

  const historicalDate = new Date('2026-12-01T12:00:00.000Z');

  const dayStart = new Date('2026-12-12T05:00:00.000Z');

  it('permite información anterior al día evaluado', () => {
    expect(() =>
      validateHistoricalStability(attendanceDate, [
        {
          name: 'Matrícula',
          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
      ]),
    ).not.toThrow();
  });

  it('rechaza registros creados posteriormente', () => {
    expect(() =>
      validateHistoricalStability(attendanceDate, [
        {
          name: 'Matrícula',
          createdAt: new Date('2026-12-13T10:00:00.000Z'),
        },
      ]),
    ).toThrow(ConflictException);
  });

  it('rechaza registros actualizados posteriormente', () => {
    expect(() =>
      validateHistoricalStability(attendanceDate, [
        {
          name: 'Turno',
          createdAt: historicalDate,
          updatedAt: new Date('2026-12-13T10:00:00.000Z'),
        },
      ]),
    ).toThrow(ConflictException);
  });

  it('rechaza cambios realizados al inicio del día evaluado', () => {
    expect(() =>
      validateHistoricalStability(attendanceDate, [
        {
          name: 'Grupo',
          updatedAt: dayStart,
        },
      ]),
    ).toThrow(ConflictException);
  });

  it('permite cambios realizados antes de iniciar el día', () => {
    expect(() =>
      validateHistoricalStability(attendanceDate, [
        {
          name: 'Grupo',
          updatedAt: new Date(dayStart.getTime() - 1),
        },
      ]),
    ).not.toThrow();
  });

  it('permite relaciones opcionales inexistentes', () => {
    expect(() =>
      validateHistoricalStability(attendanceDate, [
        {
          name: 'Grupo',
          createdAt: null,
          updatedAt: null,
        },
      ]),
    ).not.toThrow();
  });

  it('identifica la entidad que requiere revisión', () => {
    expect(() =>
      validateHistoricalStability(attendanceDate, [
        {
          name: 'Matrícula',
          updatedAt: historicalDate,
        },
        {
          name: 'Calendario',
          updatedAt: dayStart,
        },
      ]),
    ).toThrow('Calendario tiene cambios');
  });
});

describe('resolveRegularizationEntry', () => {
  const attendanceDate = new Date('2026-12-12T00:00:00.000Z');

  it('convierte una hora de Lima a UTC', () => {
    const result = resolveRegularizationEntry(attendanceDate, 'PRESENT', '08:00');

    expect(result).toEqual(new Date('2026-12-12T13:00:00.000Z'));
  });

  it('convierte la hora de una tardanza', () => {
    const result = resolveRegularizationEntry(attendanceDate, 'LATE', '08:35');

    expect(result).toEqual(new Date('2026-12-12T13:35:00.000Z'));
  });

  it('maneja correctamente el cambio de fecha UTC', () => {
    const result = resolveRegularizationEntry(attendanceDate, 'PRESENT', '23:30');

    expect(result).toEqual(new Date('2026-12-13T04:30:00.000Z'));
  });

  it('permite faltas sin hora de ingreso', () => {
    expect(resolveRegularizationEntry(attendanceDate, 'ABSENT')).toBeNull();
  });

  it('permite faltas con hora nula', () => {
    expect(resolveRegularizationEntry(attendanceDate, 'ABSENT', null)).toBeNull();
  });

  it('rechaza faltas con hora de ingreso', () => {
    expect(() => resolveRegularizationEntry(attendanceDate, 'ABSENT', '08:00')).toThrow(
      BadRequestException,
    );
  });

  it('rechaza presentes sin hora de ingreso', () => {
    expect(() => resolveRegularizationEntry(attendanceDate, 'PRESENT')).toThrow(
      BadRequestException,
    );
  });

  it('rechaza tardanzas sin hora de ingreso', () => {
    expect(() => resolveRegularizationEntry(attendanceDate, 'LATE')).toThrow(BadRequestException);
  });

  it('rechaza horas fuera del rango permitido', () => {
    expect(() => resolveRegularizationEntry(attendanceDate, 'PRESENT', '24:00')).toThrow(
      BadRequestException,
    );
  });

  it('rechaza minutos fuera del rango permitido', () => {
    expect(() => resolveRegularizationEntry(attendanceDate, 'PRESENT', '08:60')).toThrow(
      BadRequestException,
    );
  });
});
