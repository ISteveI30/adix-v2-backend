import { AttendanceAbsencesService } from './attendance-absences.service';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { parseAttendanceTime } from './attendance-time.util';

describe('AttendanceAbsencesService', () => {
  const userId = 'test-user';

  const shift = {
    id: 1,
    isActive: true,
    earlyEntryTime: parseAttendanceTime('06:30'),
    startTime: parseAttendanceTime('08:00'),
    endTime: parseAttendanceTime('13:00'),
    toleranceMinutes: 10,
  };

  const enrollment = {
    id: 1,
    studentId: 1,
    cycleId: 1,
    shiftId: 1,
    modality: 'PRESENTIAL',

    student: {
      code: 'ADX000001',
      firstNames: 'Juan',
      lastNames: 'Perez',
    },

    cycle: {
      academicPeriodId: 1,
      attendanceDays: [1, 2, 3, 4, 5, 6],
    },

    shift,
    cycleGroup: null,
  };

  const tx = {
    enrollment: {
      findMany: jest.fn(),
    },

    academicCalendar: {
      findMany: jest.fn(),
    },

    attendanceRecovery: {
      findMany: jest.fn(),
    },

    attendance: {
      findMany: jest.fn(),
      createMany: jest.fn(),
    },
  };

  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };

  const audit = {
    log: jest.fn(),
  };

  let service: AttendanceAbsencesService;

  beforeEach(() => {
    jest.clearAllMocks();

    jest.useFakeTimers();

    jest.setSystemTime(new Date('2026-12-14T13:11:00Z'));

    tx.enrollment.findMany.mockResolvedValue([enrollment]);

    tx.academicCalendar.findMany.mockResolvedValue([]);

    tx.attendanceRecovery.findMany.mockResolvedValue([]);

    tx.attendance.findMany.mockResolvedValue([]);

    tx.attendance.createMany.mockResolvedValue({
      count: 1,
    });

    audit.log.mockResolvedValue(undefined);

    service = new AttendanceAbsencesService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('genera una falta después de la tolerancia', async () => {
    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(1);

    expect(tx.attendance.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          studentId: 1,
          enrollmentId: 1,
          actualShiftId: 1,
          status: 'ABSENT',
          registrationMethod: 'SYSTEM',
          entryAt: null,
          appliedToleranceMinutes: 10,
          registeredBy: userId,
        }),
      ],

      skipDuplicates: true,
    });

    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('no genera faltas antes de la tolerancia', async () => {
    jest.setSystemTime(new Date('2026-12-14T13:05:00Z'));

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.waiting).toBe(1);

    expect(tx.attendance.createMany).not.toHaveBeenCalled();
  });

  it('respeta el límite exacto de tolerancia', async () => {
    jest.setSystemTime(new Date('2026-12-14T13:10:00Z'));

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.waiting).toBe(1);
  });

  it('no duplica una asistencia existente', async () => {
    tx.attendance.findMany.mockResolvedValue([
      {
        studentId: 1,
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.alreadyRegistered).toBe(1);

    expect(tx.attendance.createMany).not.toHaveBeenCalled();
  });

  it('excluye estudiantes virtuales', async () => {
    tx.enrollment.findMany.mockResolvedValue([
      {
        ...enrollment,
        modality: 'VIRTUAL',
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.virtual).toBe(1);
  });

  it('excluye días sin clases', async () => {
    jest.setSystemTime(new Date('2026-12-13T13:11:00Z'));

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.noClass).toBe(1);
  });

  it('excluye feriados y suspensiones', async () => {
    tx.academicCalendar.findMany.mockResolvedValue([
      {
        academicPeriodId: 1,
        cycleId: null,
        requiresAttendance: false,
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.noClass).toBe(1);
  });

  it('permite una clase excepcional', async () => {
    jest.setSystemTime(new Date('2026-12-13T13:11:00Z'));

    tx.academicCalendar.findMany.mockResolvedValue([
      {
        academicPeriodId: 1,
        cycleId: 1,
        requiresAttendance: true,
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(1);
  });

  it('detecta horarios incompletos', async () => {
    tx.enrollment.findMany.mockResolvedValue([
      {
        ...enrollment,

        shift: {
          ...shift,
          earlyEntryTime: null,
          startTime: null,
          endTime: null,
        },
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);

    expect(result.configurationErrors).toHaveLength(1);
  });

  it('detecta matrículas vigentes duplicadas', async () => {
    tx.enrollment.findMany.mockResolvedValue([
      enrollment,
      {
        ...enrollment,
        id: 2,
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);

    expect(result.configurationErrors).toHaveLength(1);
  });

  it('no genera registros sin matrículas', async () => {
    tx.enrollment.findMany.mockResolvedValue([]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.evaluated).toBe(0);

    expect(tx.attendance.createMany).not.toHaveBeenCalled();
  });

  it('conserva el horario aplicado a la falta', async () => {
    await service.reconcileToday(userId);

    expect(tx.attendance.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          scheduledEarlyEntryTime: shift.earlyEntryTime,

          scheduledEntryTime: shift.startTime,

          scheduledExitTime: shift.endTime,

          appliedToleranceMinutes: shift.toleranceMinutes,
        }),
      ],

      skipDuplicates: true,
    });
  });

  it('omite la generación automática si existe una recuperación superpuesta', async () => {
    tx.attendanceRecovery.findMany.mockResolvedValue([
      {
        id: 20,
        scheduledEntryTime: parseAttendanceTime('09:00'),
        scheduledExitTime: parseAttendanceTime('12:00'),
        attendance: { studentId: 1 },
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(0);
    expect(result.configurationErrors).toHaveLength(1);
    expect(tx.attendance.createMany).not.toHaveBeenCalled();
  });

  it('genera la falta ordinaria si la recuperación corresponde a otro turno', async () => {
    tx.attendanceRecovery.findMany.mockResolvedValue([
      {
        id: 20,
        scheduledEntryTime: parseAttendanceTime('14:00'),
        scheduledExitTime: parseAttendanceTime('18:00'),
        attendance: { studentId: 1 },
      },
    ]);

    const result = await service.reconcileToday(userId);

    expect(result.generated).toBe(1);
    expect(result.configurationErrors).toHaveLength(0);
  });
});
