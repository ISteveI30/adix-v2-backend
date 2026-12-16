import {
  classifyAttendance,
  evaluateAttendanceWindow,
  formatAttendanceTime,
  getAttendanceDate,
  getIsoWeekday,
  getLimaTimeSeconds,
  parseAttendanceTime,
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
} from './attendance-time.util';

describe('Attendance time utilities', () => {
  const morning = {
    earlyEntryTime: parseAttendanceTime('06:30'),

    startTime: parseAttendanceTime('08:00'),

    endTime: parseAttendanceTime('13:00'),

    toleranceMinutes: 10,
  };

  const schedule = resolveAttendanceSchedule(null, null, morning);

  it('conserva la fecha local antes de medianoche', () => {
    expect(getAttendanceDate(new Date('2026-12-10T04:59:59Z')).toISOString().slice(0, 10)).toBe(
      '2026-12-09',
    );
  });

  it('cambia de fecha a medianoche de Lima', () => {
    expect(getAttendanceDate(new Date('2026-12-10T05:00:00Z')).toISOString().slice(0, 10)).toBe(
      '2026-12-10',
    );
  });

  it('obtiene el jueves como día 4', () => {
    expect(getIsoWeekday(new Date('2026-12-10T00:00:00Z'))).toBe(4);
  });

  it('obtiene el domingo como día 7', () => {
    expect(getIsoWeekday(new Date('2026-12-13T00:00:00Z'))).toBe(7);
  });

  it('convierte UTC a la hora de Lima', () => {
    expect(getLimaTimeSeconds(new Date('2026-12-10T13:00:00Z'))).toBe(8 * 3600);
  });

  it('obtiene el horario general del turno', () => {
    expect(formatAttendanceTime(schedule.entryTime)).toBe('08:00');

    expect(formatAttendanceTime(schedule.exitTime)).toBe('13:00');

    expect(schedule.toleranceMinutes).toBe(10);
  });

  it('prioriza el horario general del grupo', () => {
    const result = resolveAttendanceSchedule(
      null,
      {
        entryTime: parseAttendanceTime('07:30'),
        exitTime: parseAttendanceTime('12:30'),
        toleranceMinutes: 20,
      },
      morning,
    );

    expect(formatAttendanceTime(result.entryTime)).toBe('07:30');

    expect(result.toleranceMinutes).toBe(20);
  });

  it('prioriza el horario particular del día', () => {
    const result = resolveAttendanceSchedule(
      {
        entryTime: parseAttendanceTime('09:00'),
        exitTime: parseAttendanceTime('13:00'),
        toleranceMinutes: 15,
      },
      {
        entryTime: parseAttendanceTime('08:00'),
        exitTime: parseAttendanceTime('13:00'),
        toleranceMinutes: 20,
      },
      morning,
    );

    expect(formatAttendanceTime(result.entryTime)).toBe('09:00');

    expect(result.toleranceMinutes).toBe(15);
  });

  it('hereda la tolerancia cuando es nula', () => {
    const result = resolveAttendanceSchedule(
      {
        entryTime: parseAttendanceTime('09:00'),
        exitTime: parseAttendanceTime('13:00'),
        toleranceMinutes: null,
      },
      null,
      morning,
    );

    expect(result.toleranceMinutes).toBe(10);
  });

  it('respeta la tolerancia de cero minutos', () => {
    const result = resolveAttendanceSchedule(
      {
        entryTime: parseAttendanceTime('08:00'),
        exitTime: parseAttendanceTime('13:00'),
        toleranceMinutes: 0,
      },
      null,
      morning,
    );

    expect(result.toleranceMinutes).toBe(0);
  });

  it('devuelve horario nulo si no está configurado', () => {
    const result = resolveAttendanceSchedule(null, null, null);

    expect(result.entryTime).toBeNull();
    expect(result.exitTime).toBeNull();
  });

  it('clasifica una llegada anticipada como presente', () => {
    expect(classifyAttendance(new Date('2026-12-10T12:50:00Z'), morning.startTime, 10)).toBe(
      'PRESENT',
    );
  });

  it('clasifica una llegada puntual como presente', () => {
    expect(classifyAttendance(new Date('2026-12-10T13:00:00Z'), morning.startTime, 10)).toBe(
      'PRESENT',
    );
  });

  it('incluye el límite exacto de tolerancia', () => {
    expect(classifyAttendance(new Date('2026-12-10T13:10:00Z'), morning.startTime, 10)).toBe(
      'PRESENT',
    );
  });

  it('clasifica un segundo después como tardanza', () => {
    expect(classifyAttendance(new Date('2026-12-10T13:10:01Z'), morning.startTime, 10)).toBe(
      'LATE',
    );
  });

  it('clasifica tardanza con tolerancia cero', () => {
    expect(classifyAttendance(new Date('2026-12-10T13:01:00Z'), morning.startTime, 0)).toBe('LATE');
  });

  it('clasifica un horario excepcional', () => {
    expect(
      classifyAttendance(new Date('2026-12-10T14:12:00Z'), parseAttendanceTime('09:00'), 15),
    ).toBe('PRESENT');
  });

  it('rechaza horas inválidas', () => {
    expect(() => parseAttendanceTime('25:00')).toThrow();

    expect(() => parseAttendanceTime('08:90')).toThrow();
  });

  it('rechaza entradas anteriores a la ventana', () => {
    expect(evaluateAttendanceWindow(new Date('2026-12-10T11:29:59Z'), schedule)).toBe(
      'BEFORE_WINDOW',
    );
  });

  it('permite el inicio exacto de entrada anticipada', () => {
    expect(evaluateAttendanceWindow(new Date('2026-12-10T11:30:00Z'), schedule)).toBe('PRESENT');
  });

  it('permite una entrada anticipada', () => {
    expect(evaluateAttendanceWindow(new Date('2026-12-10T12:00:00Z'), schedule)).toBe('PRESENT');
  });

  it('permite el límite exacto de tolerancia', () => {
    expect(evaluateAttendanceWindow(new Date('2026-12-10T13:10:00Z'), schedule)).toBe('PRESENT');
  });

  it('registra tardanza después de la tolerancia', () => {
    expect(evaluateAttendanceWindow(new Date('2026-12-10T13:10:01Z'), schedule)).toBe('LATE');
  });

  it('permite registrar hasta la hora de salida', () => {
    expect(evaluateAttendanceWindow(new Date('2026-12-10T18:00:00Z'), schedule)).toBe('LATE');
  });

  it('bloquea entradas después de la salida', () => {
    expect(evaluateAttendanceWindow(new Date('2026-12-10T18:00:01Z'), schedule)).toBe(
      'AFTER_WINDOW',
    );
  });

  it('hereda la entrada anticipada del turno', () => {
    expect(formatAttendanceTime(schedule.earlyEntryTime)).toBe('06:30');
  });

  it('prioriza la entrada anticipada del grupo', () => {
    const result = resolveAttendanceSchedule(
      null,
      {
        earlyEntryTime: parseAttendanceTime('07:00'),

        entryTime: null,
        exitTime: null,
        toleranceMinutes: null,
      },
      morning,
    );

    expect(formatAttendanceTime(result.earlyEntryTime)).toBe('07:00');
  });

  it('prioriza la entrada anticipada específica', () => {
    const result = resolveAttendanceSchedule(
      {
        earlyEntryTime: parseAttendanceTime('08:30'),

        entryTime: parseAttendanceTime('09:00'),

        exitTime: parseAttendanceTime('13:00'),

        toleranceMinutes: 10,
      },
      null,
      morning,
    );

    expect(formatAttendanceTime(result.earlyEntryTime)).toBe('08:30');
  });

  it('usa el inicio si no existe entrada anticipada', () => {
    const result = resolveAttendanceSchedule(null, null, {
      startTime: parseAttendanceTime('08:00'),

      endTime: parseAttendanceTime('13:00'),

      toleranceMinutes: 10,
    });

    expect(formatAttendanceTime(result.earlyEntryTime)).toBe('08:00');
  });

  it('rechaza entrada anticipada posterior al inicio', () => {
    expect(() =>
      validateAttendanceSchedule({
        ...schedule,

        earlyEntryTime: parseAttendanceTime('09:00'),
      }),
    ).toThrow();
  });

  it('rechaza salida anterior al inicio', () => {
    expect(() =>
      validateAttendanceSchedule({
        ...schedule,

        exitTime: parseAttendanceTime('07:00'),
      }),
    ).toThrow();
  });

  it('rechaza tolerancia negativa', () => {
    expect(() =>
      validateAttendanceSchedule({
        ...schedule,
        toleranceMinutes: -1,
      }),
    ).toThrow();
  });

  it('rechaza tolerancia superior a la salida', () => {
    expect(() =>
      validateAttendanceSchedule({
        ...schedule,
        toleranceMinutes: 400,
      }),
    ).toThrow();
  });

  it('rechaza horarios incompletos', () => {
    expect(() =>
      validateAttendanceSchedule({
        ...schedule,
        entryTime: null,
      }),
    ).toThrow();
  });
});
