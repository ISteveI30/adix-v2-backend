import { hasRecoveryConflict } from './attendance-recovery-conflict.util';
import { parseAttendanceTime } from './attendance-time.util';

const time = parseAttendanceTime;

const recovery = {
  id: 1,
  scheduledEntryTime: time('09:00'),
  scheduledExitTime: time('12:00'),
};

describe('hasRecoveryConflict', () => {
  it('detecta una recuperación superpuesta', () => {
    expect(hasRecoveryConflict([recovery], time('08:00'), time('13:00'))).toBe(true);
  });

  it('permite horarios consecutivos', () => {
    expect(hasRecoveryConflict([recovery], time('12:00'), time('14:00'))).toBe(false);
  });

  it('permite horarios independientes', () => {
    expect(hasRecoveryConflict([recovery], time('14:00'), time('18:00'))).toBe(false);
  });

  it('permite operar sin recuperaciones', () => {
    expect(hasRecoveryConflict([], null, null)).toBe(false);
  });

  it('protege horarios ordinarios no verificables', () => {
    expect(hasRecoveryConflict([recovery], null, null)).toBe(true);
  });

  it('protege recuperaciones sin horario verificable', () => {
    expect(
      hasRecoveryConflict([{ ...recovery, scheduledExitTime: null }], time('08:00'), time('13:00')),
    ).toBe(true);
  });

  it('excluye solamente la recuperación que se cancelará en la misma transacción', () => {
    expect(hasRecoveryConflict([recovery], time('08:00'), time('13:00'), 1)).toBe(false);
    expect(
      hasRecoveryConflict([recovery, { ...recovery, id: 2 }], time('08:00'), time('13:00'), 1),
    ).toBe(true);
  });
});
