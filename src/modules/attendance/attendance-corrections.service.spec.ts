/* eslint-disable @typescript-eslint/no-unsafe-assignment -- Jest asymmetric matchers */

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { AttendanceCorrectionsService } from './attendance-corrections.service';

import { parseAttendanceTime } from './attendance-time.util';

describe('AttendanceCorrectionsService', () => {
  const userId = 'test-user';

  const now = new Date('2026-12-14T20:00:00.000Z');

  const attendanceDate = new Date('2026-12-14T00:00:00.000Z');

  const originalEntry = new Date('2026-12-14T13:05:00.000Z');

  const correctedEntry = new Date('2026-12-14T13:30:00.000Z');

  const attendance = {
    id: 1,
    studentId: 1,
    enrollmentId: 1,
    actualShiftId: 1,

    attendanceDate,
    entryAt: originalEntry,

    status: 'PRESENT',
    registrationMethod: 'BARCODE',

    scheduledEarlyEntryTime: parseAttendanceTime('06:30'),

    scheduledEntryTime: parseAttendanceTime('08:00'),

    scheduledExitTime: parseAttendanceTime('13:00'),

    appliedToleranceMinutes: 10,

    isRecovery: false,
    isJustified: false,
    justification: null,
    justifiedAt: null,
    justifiedBy: null,

    observations: null,
    registeredBy: 'original-user',

    createdAt: originalEntry,
    updatedAt: originalEntry,

    recovery: null,

    student: {
      id: 1,
      code: 'ADX000001',
      firstNames: 'Juan',
      lastNames: 'Perez',
    },
  };

  const tx = {
    attendance: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },

    attendanceRecovery: {
      findMany: jest.fn(),
      update: jest.fn(),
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

  let service: AttendanceCorrectionsService;

  beforeEach(() => {
    jest.resetAllMocks();

    jest.useFakeTimers();
    jest.setSystemTime(now);

    prisma.$transaction.mockImplementation(async (callback) => callback(tx));

    tx.attendance.findUnique.mockResolvedValue(attendance);

    tx.attendance.update.mockResolvedValue({
      ...attendance,
      status: 'LATE',
      entryAt: correctedEntry,
      registrationMethod: 'MANUAL',
      registeredBy: userId,
      updatedAt: now,
    });

    tx.attendanceRecovery.findMany.mockResolvedValue([]);

    audit.log.mockResolvedValue(undefined);

    service = new AttendanceCorrectionsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('corrige una asistencia presente a tardanza', async () => {
    const result = await service.correct(
      1,
      {
        status: 'LATE',
        entryTime: '08:30',
        reason: 'Error en la hora registrada.',
      },
      userId,
    );

    expect(result.status).toBe('LATE');
    expect(result.corrected).toBe(true);

    expect(result.entryAt).toBe(correctedEntry.toISOString());

    expect(tx.attendance.update).toHaveBeenCalledWith({
      where: { id: 1 },

      data: expect.objectContaining({
        status: 'LATE',
        entryAt: correctedEntry,
        registrationMethod: 'MANUAL',
        registeredBy: userId,
      }),

      select: expect.any(Object),
    });
  });

  it('permite corregir una asistencia a falta', async () => {
    tx.attendance.update.mockResolvedValue({
      ...attendance,
      status: 'ABSENT',
      entryAt: null,
      registrationMethod: 'MANUAL',
    });

    const result = await service.correct(
      1,
      {
        status: 'ABSENT',
        reason: 'Registro de otro estudiante.',
      },
      userId,
    );

    expect(result.status).toBe('ABSENT');
    expect(result.entryAt).toBeNull();

    expect(tx.attendance.update).toHaveBeenCalledWith({
      where: { id: 1 },

      data: expect.objectContaining({
        status: 'ABSENT',
        entryAt: null,
      }),

      select: expect.any(Object),
    });
  });

  it('rechaza presentes sin hora de ingreso', async () => {
    await expect(
      service.correct(
        1,
        {
          status: 'PRESENT',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rechaza tardanzas sin hora de ingreso', async () => {
    await expect(
      service.correct(
        1,
        {
          status: 'LATE',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza faltas con hora de ingreso', async () => {
    await expect(
      service.correct(
        1,
        {
          status: 'ABSENT',
          entryTime: '08:00',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exige un motivo de corrección', async () => {
    await expect(
      service.correct(
        1,
        {
          status: 'ABSENT',
          reason: ' ',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza una asistencia inexistente', async () => {
    tx.attendance.findUnique.mockResolvedValue(null);

    await expect(
      service.correct(
        1,
        {
          status: 'ABSENT',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza corregir una fecha futura', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,

      attendanceDate: new Date('2026-12-15T00:00:00.000Z'),
    });

    await expect(
      service.correct(
        1,
        {
          status: 'ABSENT',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza una hora de ingreso futura', async () => {
    await expect(
      service.correct(
        1,
        {
          status: 'PRESENT',
          entryTime: '16:00',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toThrow('La hora de ingreso no puede ser futura.');
  });

  it('rechaza una hora inválida', async () => {
    await expect(
      service.correct(
        1,
        {
          status: 'PRESENT',
          entryTime: '25:00',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('protege las faltas recuperadas', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,

      status: 'ABSENT',
      entryAt: null,

      recovery: {
        id: 10,
        status: 'COMPLETED',
      },
    });

    await expect(
      service.correct(
        1,
        {
          status: 'PRESENT',
          entryTime: '08:00',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toThrow('No se puede corregir una falta recuperada.');

    expect(tx.attendance.update).not.toHaveBeenCalled();
  });

  it('protege registros históricos de recuperación', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,
      isRecovery: true,
    });

    await expect(
      service.correct(
        1,
        {
          status: 'ABSENT',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('no genera cambios ni auditoría si los datos son iguales', async () => {
    const result = await service.correct(
      1,
      {
        status: 'PRESENT',
        entryTime: '08:05',
        reason: 'Verificación de asistencia.',
      },
      userId,
    );

    expect(result.corrected).toBe(false);

    expect(tx.attendance.update).not.toHaveBeenCalled();

    expect(audit.log).not.toHaveBeenCalled();
  });

  it('retira la justificación al cambiar el estado', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,

      status: 'LATE',
      isJustified: true,
      justification: 'Motivo médico.',
      justifiedAt: now,
      justifiedBy: userId,
    });

    tx.attendance.update.mockResolvedValue({
      ...attendance,
      status: 'PRESENT',
      isJustified: false,
    });

    await service.correct(
      1,
      {
        status: 'PRESENT',
        entryTime: '08:05',
        reason: 'La tardanza fue registrada por error.',
      },
      userId,
    );

    expect(tx.attendance.update).toHaveBeenCalledWith({
      where: { id: 1 },

      data: expect.objectContaining({
        isJustified: false,
        justification: null,
        justifiedAt: null,
        justifiedBy: null,
      }),

      select: expect.any(Object),
    });
  });

  it('conserva la justificación si no cambia el estado', async () => {
    const justifiedAttendance = {
      ...attendance,

      status: 'LATE',
      isJustified: true,
      justification: 'Motivo médico.',
      justifiedAt: now,
      justifiedBy: userId,
    };

    tx.attendance.findUnique.mockResolvedValue(justifiedAttendance);

    tx.attendance.update.mockResolvedValue({
      ...justifiedAttendance,
      entryAt: correctedEntry,
      registrationMethod: 'MANUAL',
    });

    const result = await service.correct(
      1,
      {
        status: 'LATE',
        entryTime: '08:30',
        reason: 'Ajuste de hora.',
      },
      userId,
    );

    expect(result.isJustified).toBe(true);
    expect(result.justification).toBe('Motivo médico.');
  });

  it('cancela la recuperación pendiente al corregir una falta', async () => {
    const recovery = {
      id: 10,
      status: 'PLANNED',

      recoveryDate: new Date('2026-12-15T00:00:00.000Z'),

      observations: null,
      cancellationReason: null,
      cancelledAt: null,
      cancelledBy: null,
    };

    const cancelledRecovery = {
      ...recovery,

      status: 'CANCELLED',

      cancellationReason:
        'Cancelación automática por corrección de la falta: El alumno sí asistió.',

      cancelledAt: now,
      cancelledBy: userId,
    };

    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,

      status: 'ABSENT',
      entryAt: null,
      recovery,
    });

    tx.attendanceRecovery.update.mockResolvedValue(cancelledRecovery);

    tx.attendance.update.mockResolvedValue({
      ...attendance,
      recovery: cancelledRecovery,
    });

    const result = await service.correct(
      1,
      {
        status: 'PRESENT',
        entryTime: '08:05',
        reason: 'El alumno sí asistió.',
      },
      userId,
    );

    expect(result.status).toBe('PRESENT');

    expect(result.recovery?.status).toBe('CANCELLED');

    expect(tx.attendanceRecovery.update).toHaveBeenCalledTimes(1);

    expect(audit.log).toHaveBeenCalledTimes(2);
  });

  it('rechaza una corrección que se superpone con otra recuperación', async () => {
    tx.attendanceRecovery.findMany.mockResolvedValue([
      {
        id: 10,

        scheduledEntryTime: parseAttendanceTime('09:00'),

        scheduledExitTime: parseAttendanceTime('12:00'),
      },
    ]);

    await expect(
      service.correct(
        1,
        {
          status: 'LATE',
          entryTime: '08:30',
          reason: 'Corrección manual.',
        },
        userId,
      ),
    ).rejects.toThrow('La corrección se superpone con una recuperación');

    expect(tx.attendance.update).not.toHaveBeenCalled();
  });

  it('permite una recuperación en otro horario', async () => {
    tx.attendanceRecovery.findMany.mockResolvedValue([
      {
        id: 10,

        scheduledEntryTime: parseAttendanceTime('14:00'),

        scheduledExitTime: parseAttendanceTime('18:00'),
      },
    ]);

    const result = await service.correct(
      1,
      {
        status: 'LATE',
        entryTime: '08:30',
        reason: 'Corrección manual.',
      },
      userId,
    );

    expect(result.corrected).toBe(true);
  });

  it('conserva los datos históricos del horario', async () => {
    const result = await service.correct(
      1,
      {
        status: 'LATE',
        entryTime: '08:30',
        reason: 'Corrección manual.',
      },
      userId,
    );

    expect(result.enrollmentId).toBe(1);
    expect(result.actualShiftId).toBe(1);

    expect(result.attendanceDate).toBe('2026-12-14');

    expect(result.scheduledEarlyEntryTime).toBe('06:30');
    expect(result.scheduledEntryTime).toBe('08:00');
    expect(result.scheduledExitTime).toBe('13:00');
    expect(result.appliedToleranceMinutes).toBe(10);
  });

  it('registra los datos anteriores y nuevos en auditoría', async () => {
    await service.correct(
      1,
      {
        status: 'LATE',
        entryTime: '08:30',
        reason: 'Hora registrada incorrectamente.',
      },
      userId,
    );

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'ATTENDANCE',
        action: 'ADJUST',
        entity: 'Attendance',
        entityId: 1,
        performedBy: userId,

        previousData: expect.objectContaining({
          status: 'PRESENT',
          registrationMethod: 'BARCODE',
          entryAt: originalEntry.toISOString(),
        }),

        newData: expect.objectContaining({
          status: 'LATE',
          registrationMethod: 'MANUAL',
          entryAt: correctedEntry.toISOString(),

          correctionReason: 'Hora registrada incorrectamente.',
        }),
      }),

      tx,
    );
  });
});
