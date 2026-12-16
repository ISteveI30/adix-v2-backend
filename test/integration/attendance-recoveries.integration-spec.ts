import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';

import { AttendanceRecoveriesService } from '../../src/modules/attendance/attendance-recoveries.service';
import { AttendanceService } from '../../src/modules/attendance/attendance.service';
import { AttendanceRollCallService } from '../../src/modules/attendance/attendance-roll-call.service';
import { AttendanceAbsencesService } from '../../src/modules/attendance/attendance-absences.service';

import { AttendanceEntryMethod } from '../../src/modules/attendance/dto/register-attendance.dto';

import { ScheduleRecoveryDto } from '../../src/modules/attendance/dto/attendance-recovery.dto';

import { parseAttendanceTime } from '../../src/modules/attendance/attendance-time.util';

import { createTestDatabase } from './test-database';

import {
  createRecoveryFixture,
  deleteRecoveryFixture,
  type RecoveryFixture,
} from './fixtures/attendance-recovery.fixture';

describe('Attendance recoveries integration', () => {
  let prisma: PrismaService;
  let service: AttendanceRecoveriesService;
  let fixture: RecoveryFixture | undefined;

  const recoveryDate = '2026-12-14';

  const now = new Date('2026-12-14T19:05:00.000Z');

  beforeAll(async () => {
    prisma = await createTestDatabase();

    const audit = new AuditService(prisma);

    service = new AttendanceRecoveriesService(prisma, audit);
  });

  beforeEach(async () => {
    fixture = undefined;

    fixture = await createRecoveryFixture(prisma);

    jest.useFakeTimers({
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
      ],
    });

    jest.setSystemTime(now);
  });

  afterEach(async () => {
    jest.useRealTimers();

    if (fixture) {
      await deleteRecoveryFixture(prisma, fixture);
    }
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  function getFixture(): RecoveryFixture {
    if (!fixture) {
      throw new Error('Fixture no disponible.');
    }

    return fixture;
  }

  function getDto(overrides: Partial<ScheduleRecoveryDto> = {}): ScheduleRecoveryDto {
    const data = getFixture();

    return {
      attendanceId: data.attendances[0].id,
      cycleId: data.cycle.id,
      cycleGroupId: data.afternoonGroup.id,
      shiftId: data.afternoonShift.id,
      recoveryDate,

      ...overrides,
    };
  }

  async function createConflictingRecovery() {
    const data = getFixture();

    return prisma.attendanceRecovery.create({
      data: {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.morningGroup.id,
        shiftId: data.morningShift.id,
        recoveryDate: new Date('2026-12-14T00:00:00.000Z'),
        status: 'PLANNED',
        scheduledEarlyEntryTime: parseAttendanceTime('06:30'),
        scheduledEntryTime: parseAttendanceTime('08:00'),
        scheduledExitTime: parseAttendanceTime('13:00'),
        appliedToleranceMinutes: 10,
        registeredBy: data.userId,
      },
    });
  }

  function countOrdinaryAttendance() {
    return prisma.attendance.count({
      where: {
        studentId: getFixture().student.id,
        attendanceDate: new Date('2026-12-14T00:00:00.000Z'),
      },
    });
  }

  it('programa y persiste una recuperación', async () => {
    const data = getFixture();

    const result = await service.schedule(getDto(), data.userId);

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: result.id,
      },
    });

    expect(saved.status).toBe('PLANNED');
    expect(saved.entryAt).toBeNull();
    expect(saved.attendanceStatus).toBeNull();

    expect(saved.attendanceId).toBe(data.attendances[0].id);

    expect(saved.cycleGroupId).toBe(data.afternoonGroup.id);

    expect(saved.scheduledEntryTime).toEqual(parseAttendanceTime('14:00'));

    expect(saved.appliedToleranceMinutes).toBe(10);
  });

  it('confirma una recuperación y conserva la falta original', async () => {
    const data = getFixture();

    const planned = await service.schedule(getDto(), data.userId);

    const completed = await service.confirm(planned.id, data.userId);

    expect(completed.id).toBe(planned.id);
    expect(completed.status).toBe('COMPLETED');
    expect(completed.attendanceStatus).toBe('PRESENT');

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: planned.id,
      },
    });

    const absence = await prisma.attendance.findUniqueOrThrow({
      where: {
        id: data.attendances[0].id,
      },
    });

    expect(saved.entryAt).toEqual(now);
    expect(saved.confirmedAt).toEqual(now);
    expect(saved.confirmedBy).toBe(data.userId);

    expect(absence.status).toBe('ABSENT');
    expect(absence.entryAt).toBeNull();
    expect(absence.registrationMethod).toBe('SYSTEM');
  });

  it('registra una recuperación inmediata como presente', async () => {
    const data = getFixture();

    const result = await service.registerImmediate(getDto(), data.userId);

    expect(result.status).toBe('COMPLETED');
    expect(result.attendanceStatus).toBe('PRESENT');

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendanceId: data.attendances[0].id,
      },
    });

    expect(total).toBe(1);
  });

  it('registra una recuperación inmediata como tardanza', async () => {
    const data = getFixture();

    const lateTime = new Date('2026-12-14T19:11:00.000Z');

    jest.setSystemTime(lateTime);

    const result = await service.registerImmediate(getDto(), data.userId);

    expect(result.status).toBe('COMPLETED');
    expect(result.attendanceStatus).toBe('LATE');

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: result.id,
      },
    });

    expect(saved.entryAt).toEqual(lateTime);
    expect(saved.attendanceStatus).toBe('LATE');
  });

  it('no crea recuperaciones inmediatas fuera del horario permitido', async () => {
    const data = getFixture();

    jest.setSystemTime(new Date('2026-12-14T18:00:00.000Z'));

    await expect(service.registerImmediate(getDto(), data.userId)).rejects.toBeInstanceOf(
      ConflictException,
    );

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendanceId: data.attendances[0].id,
      },
    });

    expect(total).toBe(0);

    const logs = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
      },
    });

    expect(logs).toBe(0);
  });

  it('cancela una recuperación y conserva el motivo', async () => {
    const data = getFixture();

    const planned = await service.schedule(getDto(), data.userId);

    await service.cancel(
      planned.id,
      {
        reason: 'El estudiante solicitó un cambio.',
      },
      data.userId,
    );

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: planned.id,
      },
    });

    expect(saved.status).toBe('CANCELLED');

    expect(saved.cancellationReason).toBe('El estudiante solicitó un cambio.');

    expect(saved.cancelledBy).toBe(data.userId);
    expect(saved.cancelledAt).toEqual(now);
    expect(saved.entryAt).toBeNull();
    expect(saved.confirmedAt).toBeNull();
  });

  it('reprograma una recuperación cancelada sin duplicarla', async () => {
    const data = getFixture();

    const planned = await service.schedule(getDto(), data.userId);

    await service.cancel(
      planned.id,
      {
        reason: 'Cambio de fecha.',
      },
      data.userId,
    );

    const rescheduled = await service.schedule(
      getDto({
        recoveryDate: '2026-12-15',
      }),
      data.userId,
    );

    expect(rescheduled.id).toBe(planned.id);
    expect(rescheduled.status).toBe('PLANNED');
    expect(rescheduled.recoveryDate).toBe('2026-12-15');

    expect(rescheduled.cancellationReason).toBeNull();
    expect(rescheduled.cancelledAt).toBeNull();
    expect(rescheduled.cancelledBy).toBeNull();

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendanceId: data.attendances[0].id,
      },
    });

    expect(total).toBe(1);
  });

  it('rechaza recuperar una tardanza', async () => {
    const data = getFixture();

    await prisma.attendance.update({
      where: {
        id: data.attendances[0].id,
      },

      data: {
        status: 'LATE',
        registrationMethod: 'BARCODE',

        entryAt: new Date('2026-12-10T13:30:00.000Z'),
      },
    });

    await expect(service.schedule(getDto(), data.userId)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza una falta inexistente', async () => {
    const data = getFixture();

    await expect(
      service.schedule(
        getDto({
          attendanceId: 2147483647,
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza programaciones para fechas pasadas', async () => {
    const data = getFixture();

    await expect(
      service.schedule(
        getDto({
          recoveryDate: '2026-12-12',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('impide recuperar dos faltas en una misma sesión', async () => {
    const data = getFixture();

    await service.schedule(getDto(), data.userId);

    await expect(
      service.schedule(
        getDto({
          attendanceId: data.attendances[1].id,
        }),
        data.userId,
      ),
    ).rejects.toThrow('horario superpuesto');

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendance: {
          studentId: data.student.id,
        },
      },
    });

    expect(total).toBe(1);
  });

  it('permite dos recuperaciones en horarios diferentes fuera del turno habitual', async () => {
    const data = getFixture();

    await prisma.cycleGroup.update({
      where: { id: data.afternoonGroup.id },
      data: {
        earlyEntryTime: parseAttendanceTime('13:30'),
        entryTime: parseAttendanceTime('14:00'),
        exitTime: parseAttendanceTime('16:00'),
      },
    });

    await prisma.shift.update({
      where: { id: data.afternoonShift.id },
      data: {
        earlyEntryTime: parseAttendanceTime('16:15'),
        startTime: parseAttendanceTime('16:30'),
        endTime: parseAttendanceTime('18:00'),
      },
    });

    const first = await service.schedule(getDto(), data.userId);
    const second = await service.schedule(
      getDto({
        attendanceId: data.attendances[1].id,
        cycleGroupId: null,
      }),
      data.userId,
    );

    expect(first.scheduledEntryTime).toBe('14:00');
    expect(first.scheduledExitTime).toBe('16:00');
    expect(second.scheduledEntryTime).toBe('16:30');
    expect(second.scheduledExitTime).toBe('18:00');

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendance: { studentId: data.student.id },
        status: 'PLANNED',
      },
    });
    expect(total).toBe(2);
  });

  it('permite una asistencia ordinaria y una recuperación independiente', async () => {
    const data = getFixture();

    const ordinary = await prisma.attendance.create({
      data: {
        studentId: data.student.id,
        enrollmentId: data.enrollment.id,
        actualShiftId: data.morningShift.id,

        attendanceDate: new Date('2026-12-14T00:00:00.000Z'),

        entryAt: new Date('2026-12-14T12:55:00.000Z'),

        status: 'PRESENT',
        registrationMethod: 'BARCODE',

        scheduledEarlyEntryTime: parseAttendanceTime('06:30'),

        scheduledEntryTime: parseAttendanceTime('08:00'),

        scheduledExitTime: parseAttendanceTime('13:00'),

        appliedToleranceMinutes: 10,
        registeredBy: data.userId,
      },
    });

    const result = await service.registerImmediate(getDto(), data.userId);

    expect(result.status).toBe('COMPLETED');

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: {
        id: ordinary.id,
      },
    });

    expect(saved.status).toBe('PRESENT');
    expect(saved.registrationMethod).toBe('BARCODE');

    const total = await prisma.attendance.count({
      where: {
        studentId: data.student.id,
      },
    });

    expect(total).toBe(3);
  });

  it('no duplica la confirmación de una recuperación completada', async () => {
    const data = getFixture();

    const planned = await service.schedule(getDto(), data.userId);

    const first = await service.confirm(planned.id, data.userId);

    const second = await service.confirm(planned.id, data.userId);

    expect(second).toEqual(first);

    const logs = await prisma.auditLog.count({
      where: {
        entity: 'AttendanceRecovery',
        entityId: planned.id,
        action: 'UPDATE',
        performedBy: data.userId,
      },
    });

    expect(logs).toBe(1);
  });

  it('impide cancelar una recuperación completada', async () => {
    const data = getFixture();

    const result = await service.registerImmediate(getDto(), data.userId);

    await expect(
      service.cancel(
        result.id,
        {
          reason: 'Intento de cancelación.',
        },
        data.userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: result.id,
      },
    });

    expect(saved.status).toBe('COMPLETED');
  });

  it('conserva la auditoría de programación, cancelación y reprogramación', async () => {
    const data = getFixture();

    const planned = await service.schedule(getDto(), data.userId);

    await service.cancel(
      planned.id,
      {
        reason: 'Cambio solicitado.',
      },
      data.userId,
    );

    await service.schedule(
      getDto({
        recoveryDate: '2026-12-15',
      }),
      data.userId,
    );

    const logs = await prisma.auditLog.findMany({
      where: {
        entity: 'AttendanceRecovery',
        entityId: planned.id,
        performedBy: data.userId,
      },

      orderBy: {
        id: 'asc',
      },
    });

    expect(logs.map((log) => log.action)).toEqual(['CREATE', 'CANCEL', 'UPDATE']);

    expect(logs[1].previousData).not.toBeNull();
    expect(logs[1].newData).not.toBeNull();

    expect(logs[2].previousData).not.toBeNull();
    expect(logs[2].newData).not.toBeNull();
  });

  it('impide programaciones concurrentes para la misma falta', async () => {
    const data = getFixture();

    const results = await Promise.allSettled([
      service.schedule(getDto(), data.userId),

      service.schedule(getDto(), data.userId),
    ]);

    const successful = results.filter((result) => result.status === 'fulfilled');

    expect(successful.length).toBeGreaterThanOrEqual(1);

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendanceId: data.attendances[0].id,
      },
    });

    expect(total).toBe(1);
  });

  it('impide recuperaciones concurrentes en horarios superpuestos', async () => {
    const data = getFixture();

    const results = await Promise.allSettled([
      service.schedule(getDto(), data.userId),

      service.schedule(
        getDto({
          attendanceId: data.attendances[1].id,
        }),
        data.userId,
      ),
    ]);

    const successful = results.filter((result) => result.status === 'fulfilled');

    const rejected = results.filter((result) => result.status === 'rejected');

    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendance: {
          studentId: data.student.id,
        },

        status: 'PLANNED',
      },
    });

    expect(total).toBe(1);
  });

  it('impide confirmaciones concurrentes duplicadas', async () => {
    const data = getFixture();

    const planned = await service.schedule(getDto(), data.userId);

    const results = await Promise.allSettled([
      service.confirm(planned.id, data.userId),

      service.confirm(planned.id, data.userId),
    ]);

    const successful = results.filter((result) => result.status === 'fulfilled');

    expect(successful.length).toBeGreaterThanOrEqual(1);

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: planned.id,
      },
    });

    expect(saved.status).toBe('COMPLETED');

    const logs = await prisma.auditLog.count({
      where: {
        entity: 'AttendanceRecovery',
        entityId: planned.id,
        action: 'UPDATE',
        performedBy: data.userId,
      },
    });

    expect(logs).toBe(1);
  });

  it('revierte la programación si falla la auditoría', async () => {
    const data = getFixture();

    const audit = new AuditService(prisma);

    const isolatedService = new AttendanceRecoveriesService(prisma, audit);

    const auditSpy = jest
      .spyOn(audit, 'log')
      .mockRejectedValueOnce(new Error('Error de auditoría simulado'));

    try {
      await expect(isolatedService.schedule(getDto(), data.userId)).rejects.toThrow(
        'Error de auditoría simulado',
      );

      const total = await prisma.attendanceRecovery.count({
        where: {
          attendanceId: data.attendances[0].id,
        },
      });

      expect(total).toBe(0);
    } finally {
      auditSpy.mockRestore();
    }
  });

  it('rechaza una recuperación superpuesta sin asistencia ordinaria registrada', async () => {
    const data = getFixture();
    jest.setSystemTime(new Date('2026-12-14T12:00:00.000Z'));
    expect(await countOrdinaryAttendance()).toBe(0);

    await expect(
      service.schedule(
        getDto({
          cycleGroupId: data.morningGroup.id,
          shiftId: data.morningShift.id,
        }),
        data.userId,
      ),
    ).rejects.toThrow('turno habitual');

    expect(
      await prisma.attendanceRecovery.count({
        where: { attendanceId: data.attendances[0].id },
      }),
    ).toBe(0);
  });

  it('revalida el horario habitual antes de confirmar una recuperación', async () => {
    const data = getFixture();
    const planned = await createConflictingRecovery();
    jest.setSystemTime(new Date('2026-12-14T13:05:00.000Z'));

    await expect(service.confirm(planned.id, data.userId)).rejects.toThrow('turno habitual');

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({ where: { id: planned.id } });
    expect(saved.status).toBe('PLANNED');
    expect(saved.entryAt).toBeNull();
  });

  it('bloquea el registro ordinario por carnet ante una recuperación superpuesta', async () => {
    const data = getFixture();
    await createConflictingRecovery();
    jest.setSystemTime(new Date('2026-12-14T13:05:00.000Z'));
    const studentCode = data.student.code.trim().toUpperCase();
    await prisma.student.update({
      where: { id: data.student.id },
      data: { code: studentCode },
    });
    const attendance = new AttendanceService(prisma, new AuditService(prisma));

    await expect(
      attendance.register(
        { studentCode, registrationMethod: AttendanceEntryMethod.BARCODE },
        data.userId,
      ),
    ).rejects.toThrow('recuperación superpuesta');
    expect(await countOrdinaryAttendance()).toBe(0);
  });

  it('permite el registro por carnet después de cancelar una recuperación incompatible', async () => {
    const data = getFixture();
    const planned = await createConflictingRecovery();
    await service.cancel(planned.id, { reason: 'Horario incompatible.' }, data.userId);
    jest.setSystemTime(new Date('2026-12-14T13:05:00.000Z'));
    const studentCode = data.student.code.trim().toUpperCase();
    await prisma.student.update({
      where: { id: data.student.id },
      data: { code: studentCode },
    });
    const attendance = new AttendanceService(prisma, new AuditService(prisma));

    const result = await attendance.register(
      { studentCode, registrationMethod: AttendanceEntryMethod.BARCODE },
      data.userId,
    );
    expect(result.attendance.status).toBe('PRESENT');
    expect(await countOrdinaryAttendance()).toBe(1);
  });

  it('bloquea el pase de lista ante una recuperación superpuesta', async () => {
    const data = getFixture();
    await createConflictingRecovery();
    jest.setSystemTime(new Date('2026-12-14T13:05:00.000Z'));
    const rollCall = new AttendanceRollCallService(prisma, new AuditService(prisma));

    await expect(
      rollCall.save(
        {
          cycleGroupId: data.morningGroup.id,
          date: recoveryDate,
          items: [{ enrollmentId: data.enrollment.id, status: 'PRESENT' }],
        },
        data.userId,
      ),
    ).rejects.toThrow('recuperación superpuesta');
    expect(await countOrdinaryAttendance()).toBe(0);
  });

  it('permite el pase de lista cuando la recuperación corresponde a otro turno', async () => {
    const data = getFixture();
    await service.schedule(getDto(), data.userId);
    jest.setSystemTime(new Date('2026-12-14T13:05:00.000Z'));
    const rollCall = new AttendanceRollCallService(prisma, new AuditService(prisma));

    const result = await rollCall.save(
      {
        cycleGroupId: data.morningGroup.id,
        date: recoveryDate,
        items: [{ enrollmentId: data.enrollment.id, status: 'PRESENT' }],
      },
      data.userId,
    );
    expect(result.created).toBe(1);
    expect(await countOrdinaryAttendance()).toBe(1);
  });

  it('envía a revisión la falta automática con recuperación superpuesta', async () => {
    const data = getFixture();
    await createConflictingRecovery();
    jest.setSystemTime(new Date('2026-12-14T13:11:00.000Z'));
    const absences = new AttendanceAbsencesService(prisma, new AuditService(prisma));

    const result = await absences.reconcileToday(data.userId);
    expect(
      result.configurationErrors.find((item) => item.studentId === data.student.id)?.message,
    ).toContain('recuperación superpuesta');
    expect(await countOrdinaryAttendance()).toBe(0);
  });

  it('genera la falta automática cuando existe una recuperación en otro turno', async () => {
    const data = getFixture();
    await service.schedule(getDto(), data.userId);
    jest.setSystemTime(new Date('2026-12-14T13:11:00.000Z'));
    const absences = new AttendanceAbsencesService(prisma, new AuditService(prisma));

    const result = await absences.reconcileToday(data.userId);
    expect(result.configurationErrors.some((item) => item.studentId === data.student.id)).toBe(
      false,
    );
    const saved = await prisma.attendance.findUniqueOrThrow({
      where: {
        studentId_attendanceDate: {
          studentId: data.student.id,
          attendanceDate: new Date('2026-12-14T00:00:00.000Z'),
        },
      },
    });
    expect(saved.status).toBe('ABSENT');
    expect(saved.registrationMethod).toBe('SYSTEM');
  });
});
