/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { AttendanceRecoveriesService } from './attendance-recoveries.service';

import { parseAttendanceTime } from './attendance-time.util';

describe('AttendanceRecoveriesService', () => {
  const userId = 'test-user';

  const today = new Date('2026-12-14T00:00:00.000Z');

  const absenceDate = new Date('2026-12-12T00:00:00.000Z');

  const startDate = new Date('2026-12-01T00:00:00.000Z');

  const endDate = new Date('2026-12-31T00:00:00.000Z');

  const now = new Date('2026-12-14T19:05:00.000Z');

  const earlyEntryTime = parseAttendanceTime('13:30');
  const entryTime = parseAttendanceTime('14:00');
  const exitTime = parseAttendanceTime('18:00');

  const student = {
    id: 1,
    code: 'ADX000001',
    firstNames: 'Juan',
    lastNames: 'Perez',
    isActive: true,
  };

  const absence = {
    id: 1,
    studentId: 1,
    enrollmentId: 1,
    status: 'ABSENT',
    attendanceDate: absenceDate,
    actualShiftId: 1,
    isJustified: false,
    justification: null,

    scheduledEntryTime: parseAttendanceTime('08:00'),

    scheduledExitTime: parseAttendanceTime('13:00'),

    student,

    enrollment: {
      id: 1,
      cycleId: 1,
      cycleGroupId: 1,

      cycle: {
        id: 1,
        name: 'Semestral',
      },

      cycleGroup: {
        id: 1,
        name: 'Grupo Mañana',
      },
    },
  };

  const cycle = {
    id: 1,
    academicPeriodId: 1,
    status: 'ACTIVE',
    startDate,
    endDate,

    attendanceDays: [1, 2, 3, 4, 5, 6],

    academicPeriod: {
      status: 'ACTIVE',
      startDate,
      endDate,
    },
  };

  const shift = {
    id: 2,
    name: 'Tarde',
    isActive: true,
    earlyEntryTime,
    startTime: entryTime,
    endTime: exitTime,
    toleranceMinutes: 10,
  };

  const group = {
    id: 2,
    name: 'Grupo Tarde',
    shiftId: 2,
    modality: 'PRESENTIAL',
    isActive: true,

    earlyEntryTime: null,
    entryTime: null,
    exitTime: null,
    toleranceMinutes: null,

    schedules: [],
  };

  const dto = {
    attendanceId: 1,
    cycleId: 1,
    cycleGroupId: 2,
    shiftId: 2,
    recoveryDate: '2026-12-14',
  };

  const recovery = {
    id: 10,
    attendanceId: 1,
    cycleId: 1,
    cycleGroupId: 2,
    shiftId: 2,

    recoveryDate: today,

    status: 'PLANNED',
    entryAt: null,
    attendanceStatus: null,

    scheduledEarlyEntryTime: earlyEntryTime,
    scheduledEntryTime: entryTime,
    scheduledExitTime: exitTime,
    appliedToleranceMinutes: 10,

    observations: null,
    cancellationReason: null,

    registeredBy: userId,
    confirmedBy: null,
    cancelledBy: null,
    confirmedAt: null,
    cancelledAt: null,

    createdAt: now,
    updatedAt: now,

    attendance: absence,

    cycle: {
      id: 1,
      name: 'Semestral',

      academicPeriod: {
        id: 1,
        code: '2026-II',
      },
    },

    cycleGroup: {
      id: 2,
      name: 'Grupo Tarde',
    },

    shift: {
      id: 2,
      name: 'Tarde',
    },
  };

  const tx = {
    enrollment: {
      findMany: jest.fn(),
    },

    attendance: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },

    attendanceRecovery: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },

    cycle: {
      findUnique: jest.fn(),
    },

    shift: {
      findUnique: jest.fn(),
    },

    cycleGroup: {
      findFirst: jest.fn(),
    },

    academicCalendar: {
      findMany: jest.fn(),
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

  let service: AttendanceRecoveriesService;

  beforeEach(() => {
    jest.clearAllMocks();

    jest.useFakeTimers();
    jest.setSystemTime(now);

    tx.attendance.findUnique.mockReset();

    tx.attendance.findUnique.mockResolvedValueOnce(absence).mockResolvedValue(null);

    tx.attendanceRecovery.findUnique.mockResolvedValue(null);

    tx.attendanceRecovery.findMany.mockResolvedValue([]);

    tx.enrollment.findMany.mockResolvedValue([]);

    tx.attendanceRecovery.create.mockResolvedValue(recovery);

    tx.attendanceRecovery.update.mockResolvedValue(recovery);

    tx.cycle.findUnique.mockResolvedValue(cycle);
    tx.shift.findUnique.mockResolvedValue(shift);
    tx.cycleGroup.findFirst.mockResolvedValue(group);

    tx.academicCalendar.findMany.mockResolvedValue([]);

    audit.log.mockResolvedValue(undefined);

    service = new AttendanceRecoveriesService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('permite programar una recuperación', async () => {
    const result = await service.schedule(dto, userId);

    expect(result.status).toBe('PLANNED');

    expect(tx.attendanceRecovery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        attendanceId: 1,
        status: 'PLANNED',
        entryAt: null,
      }),
      select: expect.any(Object),
    });

    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('rechaza una asistencia inexistente', async () => {
    tx.attendance.findUnique.mockReset();
    tx.attendance.findUnique.mockResolvedValue(null);

    await expect(service.schedule(dto, userId)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza la recuperación de una tardanza', async () => {
    tx.attendance.findUnique.mockReset();

    tx.attendance.findUnique.mockResolvedValue({
      ...absence,
      status: 'LATE',
    });

    await expect(service.schedule(dto, userId)).rejects.toBeInstanceOf(ConflictException);

    expect(tx.attendanceRecovery.create).not.toHaveBeenCalled();
  });

  it('rechaza una recuperación para una fecha pasada', async () => {
    await expect(
      service.schedule(
        {
          ...dto,
          recoveryDate: '2026-12-13',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rechaza recuperar una falta ya recuperada', async () => {
    tx.attendanceRecovery.findUnique.mockResolvedValue({
      ...recovery,
      status: 'COMPLETED',
    });

    await expect(service.schedule(dto, userId)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza recuperaciones con horarios superpuestos', async () => {
    tx.attendanceRecovery.findMany.mockResolvedValue([
      {
        id: 20,
        scheduledEntryTime: parseAttendanceTime('15:00'),

        scheduledExitTime: parseAttendanceTime('17:00'),

        shift: {
          name: 'Tarde',
        },
      },
    ]);

    await expect(service.schedule(dto, userId)).rejects.toThrow('horario superpuesto');

    expect(tx.attendanceRecovery.create).not.toHaveBeenCalled();
  });

  it('permite recuperaciones en horarios separados', async () => {
    tx.attendanceRecovery.findMany.mockResolvedValue([
      {
        id: 20,

        scheduledEntryTime: parseAttendanceTime('08:00'),

        scheduledExitTime: parseAttendanceTime('13:00'),

        shift: {
          name: 'Mañana',
        },
      },
    ]);

    const result = await service.schedule(dto, userId);

    expect(result.status).toBe('PLANNED');
  });

  it('rechaza superposición con asistencia ordinaria registrada', async () => {
    tx.attendance.findUnique.mockReset();

    tx.attendance.findUnique.mockResolvedValueOnce(absence).mockResolvedValueOnce({
      id: 5,
      status: 'PRESENT',

      scheduledEntryTime: parseAttendanceTime('14:00'),

      scheduledExitTime: parseAttendanceTime('18:00'),
    });

    await expect(service.schedule(dto, userId)).rejects.toThrow('turno habitual');
  });

  it('permite asistencia habitual y recuperación en diferentes horarios', async () => {
    tx.attendance.findUnique.mockReset();

    tx.attendance.findUnique.mockResolvedValueOnce(absence).mockResolvedValueOnce({
      id: 5,
      status: 'PRESENT',

      scheduledEntryTime: parseAttendanceTime('08:00'),

      scheduledExitTime: parseAttendanceTime('13:00'),
    });

    const result = await service.schedule(dto, userId);

    expect(result.status).toBe('PLANNED');
  });

  it('rechaza una recuperación en un turno finalizado', async () => {
    jest.setSystemTime(new Date('2026-12-15T00:00:00.000Z'));

    await expect(service.schedule(dto, userId)).rejects.toThrow(
      'turno de recuperación ya finalizó',
    );
  });

  it('permite registrar una recuperación inmediata', async () => {
    tx.attendanceRecovery.create.mockResolvedValue({
      ...recovery,
      status: 'COMPLETED',
      attendanceStatus: 'PRESENT',
      entryAt: now,
      confirmedAt: now,
      confirmedBy: userId,
    });

    const result = await service.registerImmediate(dto, userId);

    expect(result.status).toBe('COMPLETED');
    expect(result.attendanceStatus).toBe('PRESENT');

    expect(tx.attendanceRecovery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: 'COMPLETED',
        attendanceStatus: 'PRESENT',
        entryAt: now,
      }),

      select: expect.any(Object),
    });

    expect(tx.attendance.update).not.toHaveBeenCalled();
  });

  it('clasifica una recuperación inmediata como tardanza', async () => {
    const lateTime = new Date('2026-12-14T19:30:00.000Z');

    jest.setSystemTime(lateTime);

    tx.attendanceRecovery.create.mockResolvedValue({
      ...recovery,
      status: 'COMPLETED',
      attendanceStatus: 'LATE',
      entryAt: lateTime,
      confirmedAt: lateTime,
      confirmedBy: userId,
    });

    const result = await service.registerImmediate(dto, userId);

    expect(result.attendanceStatus).toBe('LATE');

    expect(tx.attendanceRecovery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        attendanceStatus: 'LATE',
        entryAt: lateTime,
      }),

      select: expect.any(Object),
    });
  });

  it('rechaza una recuperación inmediata antes de la entrada anticipada', async () => {
    jest.setSystemTime(new Date('2026-12-14T18:00:00.000Z'));

    await expect(service.registerImmediate(dto, userId)).rejects.toThrow(
      'El ingreso está permitido',
    );

    expect(tx.attendanceRecovery.create).not.toHaveBeenCalled();
  });

  it('permite reprogramar una recuperación cancelada', async () => {
    tx.attendanceRecovery.findUnique.mockResolvedValue({
      ...recovery,
      status: 'CANCELLED',
      cancellationReason: 'Cambio de fecha.',
      cancelledAt: now,
      cancelledBy: userId,
    });

    const result = await service.schedule(dto, userId);

    expect(result.status).toBe('PLANNED');

    expect(tx.attendanceRecovery.update).toHaveBeenCalledWith({
      where: {
        id: recovery.id,
      },

      data: expect.objectContaining({
        status: 'PLANNED',
        cancellationReason: null,
        cancelledAt: null,
        cancelledBy: null,
      }),

      select: expect.any(Object),
    });

    expect(tx.attendanceRecovery.create).not.toHaveBeenCalled();
  });

  it('excluye la propia recuperación al reprogramar', async () => {
    tx.attendanceRecovery.findUnique.mockResolvedValue(recovery);

    await service.schedule(dto, userId);

    expect(tx.attendanceRecovery.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: {
            not: recovery.id,
          },

          status: {
            in: ['PLANNED', 'COMPLETED'],
          },
        }),
      }),
    );
  });

  it('permite confirmar una recuperación programada', async () => {
    tx.attendance.findUnique.mockReset();
    tx.attendance.findUnique.mockResolvedValue(null);

    tx.attendanceRecovery.findUnique.mockResolvedValue(recovery);

    tx.attendanceRecovery.update.mockResolvedValue({
      ...recovery,
      status: 'COMPLETED',
      attendanceStatus: 'PRESENT',
      entryAt: now,
      confirmedAt: now,
      confirmedBy: userId,
    });

    const result = await service.confirm(recovery.id, userId);

    expect(result.status).toBe('COMPLETED');
    expect(result.attendance.status).toBe('ABSENT');

    expect(tx.attendanceRecovery.update).toHaveBeenCalledWith({
      where: {
        id: recovery.id,
      },

      data: expect.objectContaining({
        status: 'COMPLETED',
        attendanceStatus: 'PRESENT',
        confirmedBy: userId,
      }),

      select: expect.any(Object),
    });

    expect(tx.attendance.update).not.toHaveBeenCalled();
  });

  it('rechaza confirmar una recuperación cancelada', async () => {
    tx.attendanceRecovery.findUnique.mockResolvedValue({
      ...recovery,
      status: 'CANCELLED',
    });

    await expect(service.confirm(recovery.id, userId)).rejects.toBeInstanceOf(ConflictException);
  });

  it('no duplica la confirmación de una recuperación completada', async () => {
    tx.attendanceRecovery.findUnique.mockResolvedValue({
      ...recovery,
      status: 'COMPLETED',
      attendanceStatus: 'PRESENT',
      entryAt: now,
      confirmedAt: now,
      confirmedBy: userId,
    });

    const result = await service.confirm(recovery.id, userId);

    expect(result.status).toBe('COMPLETED');

    expect(tx.attendanceRecovery.update).not.toHaveBeenCalled();

    expect(audit.log).not.toHaveBeenCalled();
  });

  it('permite cancelar una recuperación pendiente', async () => {
    tx.attendanceRecovery.findUnique.mockResolvedValue(recovery);

    tx.attendanceRecovery.update.mockResolvedValue({
      ...recovery,
      status: 'CANCELLED',
      cancellationReason: 'Cambio de fecha.',
      cancelledAt: now,
      cancelledBy: userId,
    });

    const result = await service.cancel(
      recovery.id,
      {
        reason: 'Cambio de fecha.',
      },
      userId,
    );

    expect(result.status).toBe('CANCELLED');
    expect(result.cancellationReason).toBe('Cambio de fecha.');

    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('impide cancelar una recuperación completada', async () => {
    tx.attendanceRecovery.findUnique.mockResolvedValue({
      ...recovery,
      status: 'COMPLETED',
    });

    await expect(
      service.cancel(
        recovery.id,
        {
          reason: 'Cambio de fecha.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.attendanceRecovery.update).not.toHaveBeenCalled();
  });

  it('rechaza una recuperación superpuesta aunque no exista asistencia ordinaria', async () => {
    tx.enrollment.findMany.mockResolvedValue([
      {
        modality: 'PRESENTIAL',
        cycle,
        shift,
        cycleGroup: null,
      },
    ]);

    await expect(service.schedule(dto, userId)).rejects.toThrow('turno habitual');

    expect(tx.attendanceRecovery.create).not.toHaveBeenCalled();
  });

  it('permite una recuperación fuera del horario de matrícula sin asistencia ordinaria', async () => {
    tx.enrollment.findMany.mockResolvedValue([
      {
        modality: 'PRESENTIAL',
        cycle,
        shift: {
          ...shift,
          id: 1,
          earlyEntryTime: parseAttendanceTime('06:30'),
          startTime: parseAttendanceTime('08:00'),
          endTime: parseAttendanceTime('13:00'),
        },
        cycleGroup: null,
      },
    ]);

    const result = await service.schedule(dto, userId);

    expect(result.status).toBe('PLANNED');
    expect(tx.attendanceRecovery.create).toHaveBeenCalledTimes(1);
  });
});
