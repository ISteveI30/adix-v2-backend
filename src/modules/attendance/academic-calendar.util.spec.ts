import { BadRequestException } from '@nestjs/common';

import { resolveCalendarAttendance, validateCalendarEventType } from './academic-calendar.util';

describe('validateCalendarEventType', () => {
  it('permite feriados sin asistencia', () => {
    expect(() => validateCalendarEventType('HOLIDAY', false)).not.toThrow();
  });

  it('rechaza feriados con asistencia', () => {
    expect(() => validateCalendarEventType('HOLIDAY', true)).toThrow(BadRequestException);
  });

  it('permite suspensiones sin asistencia', () => {
    expect(() => validateCalendarEventType('SUSPENSION', false)).not.toThrow();
  });

  it('rechaza suspensiones con asistencia', () => {
    expect(() => validateCalendarEventType('SUSPENSION', true)).toThrow(BadRequestException);
  });

  it('permite recuperación de clases con asistencia', () => {
    expect(() => validateCalendarEventType('RECOVERY', true)).not.toThrow();
  });

  it('rechaza recuperación de clases sin asistencia', () => {
    expect(() => validateCalendarEventType('RECOVERY', false)).toThrow(BadRequestException);
  });

  it('permite clases extraordinarias con asistencia', () => {
    expect(() => validateCalendarEventType('SPECIAL_CLASS', true)).not.toThrow();
  });

  it('rechaza clases extraordinarias sin asistencia', () => {
    expect(() => validateCalendarEventType('SPECIAL_CLASS', false)).toThrow(BadRequestException);
  });

  it('permite otros eventos con asistencia', () => {
    expect(() => validateCalendarEventType('OTHER', true)).not.toThrow();
  });

  it('permite otros eventos sin asistencia', () => {
    expect(() => validateCalendarEventType('OTHER', false)).not.toThrow();
  });
});

describe('resolveCalendarAttendance', () => {
  const cycleId = 1;

  const attendanceDays = [1, 2, 3, 4, 5, 6];

  it('permite asistencia en un día habitual', () => {
    expect(resolveCalendarAttendance(cycleId, attendanceDays, 1, [])).toBe(true);
  });

  it('no requiere asistencia un domingo habitual', () => {
    expect(resolveCalendarAttendance(cycleId, attendanceDays, 7, [])).toBe(false);
  });

  it('bloquea asistencia por un feriado general', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 1, [
        {
          cycleId: null,
          requiresAttendance: false,
        },
      ]),
    ).toBe(false);
  });

  it('permite clases extraordinarias en domingo', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 7, [
        {
          cycleId: null,
          requiresAttendance: true,
        },
      ]),
    ).toBe(true);
  });

  it('prioriza un evento específico sobre un feriado general', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 1, [
        {
          cycleId: null,
          requiresAttendance: false,
        },
        {
          cycleId: 1,
          requiresAttendance: true,
        },
      ]),
    ).toBe(true);
  });

  it('prioriza una suspensión específica sobre clases generales', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 1, [
        {
          cycleId: null,
          requiresAttendance: true,
        },
        {
          cycleId: 1,
          requiresAttendance: false,
        },
      ]),
    ).toBe(false);
  });

  it('ignora los eventos de otros ciclos', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 1, [
        {
          cycleId: 2,
          requiresAttendance: false,
        },
      ]),
    ).toBe(true);
  });

  it('aplica el evento general si no existe uno específico', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 1, [
        {
          cycleId: null,
          requiresAttendance: false,
        },
        {
          cycleId: 2,
          requiresAttendance: true,
        },
      ]),
    ).toBe(false);
  });

  it('prioriza la suspensión ante eventos generales contradictorios', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 1, [
        {
          cycleId: null,
          requiresAttendance: true,
        },
        {
          cycleId: null,
          requiresAttendance: false,
        },
      ]),
    ).toBe(false);
  });

  it('prioriza la suspensión ante eventos específicos contradictorios', () => {
    expect(
      resolveCalendarAttendance(cycleId, attendanceDays, 1, [
        {
          cycleId: 1,
          requiresAttendance: true,
        },
        {
          cycleId: 1,
          requiresAttendance: false,
        },
      ]),
    ).toBe(false);
  });
});
