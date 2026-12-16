import { parseAttendanceTime } from './attendance-time.util';

import { schedulesOverlap } from './attendance-recovery-overlap.util';

describe('schedulesOverlap', () => {
  function overlap(firstEntry: string, firstExit: string, secondEntry: string, secondExit: string) {
    return schedulesOverlap(
      parseAttendanceTime(firstEntry),
      parseAttendanceTime(firstExit),
      parseAttendanceTime(secondEntry),
      parseAttendanceTime(secondExit),
    );
  }

  it('detecta horarios idénticos', () => {
    expect(overlap('08:00', '13:00', '08:00', '13:00')).toBe(true);
  });

  it('detecta una superposición parcial al inicio', () => {
    expect(overlap('08:00', '13:00', '07:00', '09:00')).toBe(true);
  });

  it('detecta una superposición parcial al final', () => {
    expect(overlap('08:00', '13:00', '12:00', '15:00')).toBe(true);
  });

  it('detecta un horario contenido dentro de otro', () => {
    expect(overlap('08:00', '13:00', '09:00', '11:00')).toBe(true);
  });

  it('detecta un horario que contiene completamente a otro', () => {
    expect(overlap('09:00', '11:00', '08:00', '13:00')).toBe(true);
  });

  it('permite horarios separados', () => {
    expect(overlap('08:00', '13:00', '14:00', '18:00')).toBe(false);
  });

  it('permite horarios consecutivos', () => {
    expect(overlap('08:00', '13:00', '13:00', '18:00')).toBe(false);
  });

  it('permite horarios consecutivos en orden inverso', () => {
    expect(overlap('13:00', '18:00', '08:00', '13:00')).toBe(false);
  });

  it('detecta superposiciones de un minuto', () => {
    expect(overlap('08:00', '13:00', '12:59', '18:00')).toBe(true);
  });

  it('permite una separación de un minuto', () => {
    expect(overlap('08:00', '13:00', '13:01', '18:00')).toBe(false);
  });
});
