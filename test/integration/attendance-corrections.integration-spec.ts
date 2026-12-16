import { BadRequestException, ConflictException } from '@nestjs/common';

import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';

import { AttendanceCorrectionsService } from '../../src/modules/attendance/attendance-corrections.service';
import { AttendanceRecoveriesService } from '../../src/modules/attendance/attendance-recoveries.service';

import { parseAttendanceTime } from '../../src/modules/attendance/attendance-time.util';

import { createTestDatabase } from './test-database';

import {
  createRecoveryFixture,
  deleteRecoveryFixture,
  type RecoveryFixture,
} from './fixtures/attendance-recovery.fixture';

describe('Attendance corrections integration', () => {
  let prisma: PrismaService;
  let audit: AuditService;

  let corrections: AttendanceCorrectionsService;
  let recoveries: AttendanceRecoveriesService;

  let fixture: RecoveryFixture | undefined;

  const now = new Date('2026-12-14T19:05:00.000Z');

  beforeAll(async () => {
    prisma = await createTestDatabase();

    audit = new AuditService(prisma);

    corrections = new AttendanceCorrectionsService(prisma, audit);

    recoveries = new AttendanceRecoveriesService(prisma, audit);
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

  async function scheduleRecovery() {
    const data = getFixture();

    return recoveries.schedule(
      {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.afternoonGroup.id,
        shiftId: data.afternoonShift.id,
        recoveryDate: '2026-12-14',
      },
      data.userId,
    );
  }

  it('corrige una falta a presente y persiste la hora de Lima', async () => {
    const data = getFixture();

    const attendanceId = data.attendances[0].id;

    const result = await corrections.correct(
      attendanceId,
      {
        status: 'PRESENT',
        entryTime: '07:55',
        reason: 'El estudiante sí asistió.',
      },
      data.userId,
    );

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
    });

    expect(result.corrected).toBe(true);

    expect(saved.status).toBe('PRESENT');
    expect(saved.registrationMethod).toBe('MANUAL');

    expect(saved.entryAt).toEqual(new Date('2026-12-10T12:55:00.000Z'));

    expect(saved.registeredBy).toBe(data.userId);
  });

  it('corrige una falta a tardanza', async () => {
    const data = getFixture();

    const attendanceId = data.attendances[0].id;

    await corrections.correct(
      attendanceId,
      {
        status: 'LATE',
        entryTime: '08:30',
        reason: 'Se verificó el ingreso tardío.',
      },
      data.userId,
    );

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
    });

    expect(saved.status).toBe('LATE');

    expect(saved.entryAt).toEqual(new Date('2026-12-10T13:30:00.000Z'));
  });

  it('corrige una asistencia presente a falta', async () => {
    const data = getFixture();

    const attendanceId = data.attendances[0].id;

    await prisma.attendance.update({
      where: { id: attendanceId },

      data: {
        status: 'PRESENT',
        registrationMethod: 'BARCODE',

        entryAt: new Date('2026-12-10T13:00:00.000Z'),
      },
    });

    await corrections.correct(
      attendanceId,
      {
        status: 'ABSENT',
        reason: 'El carnet fue registrado por error.',
      },
      data.userId,
    );

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
    });

    expect(saved.status).toBe('ABSENT');
    expect(saved.entryAt).toBeNull();
    expect(saved.registrationMethod).toBe('MANUAL');
  });

  it('conserva la fecha, matrícula y horario histórico', async () => {
    const data = getFixture();

    const original = data.attendances[0];

    await corrections.correct(
      original.id,
      {
        status: 'LATE',
        entryTime: '08:25',
        reason: 'Corrección de ingreso.',
      },
      data.userId,
    );

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: original.id },
    });

    expect(saved.studentId).toBe(original.studentId);
    expect(saved.enrollmentId).toBe(original.enrollmentId);
    expect(saved.actualShiftId).toBe(original.actualShiftId);

    expect(saved.attendanceDate).toEqual(original.attendanceDate);

    expect(saved.scheduledEarlyEntryTime).toEqual(original.scheduledEarlyEntryTime);

    expect(saved.scheduledEntryTime).toEqual(original.scheduledEntryTime);

    expect(saved.scheduledExitTime).toEqual(original.scheduledExitTime);

    expect(saved.appliedToleranceMinutes).toBe(original.appliedToleranceMinutes);
  });

  it('retira la justificación cuando cambia el estado', async () => {
    const data = getFixture();

    const attendanceId = data.attendances[0].id;

    await prisma.attendance.update({
      where: { id: attendanceId },

      data: {
        isJustified: true,
        justification: 'Motivo médico.',
        justifiedAt: now,
        justifiedBy: data.userId,
      },
    });

    await corrections.correct(
      attendanceId,
      {
        status: 'PRESENT',
        entryTime: '08:00',
        reason: 'Se confirmó que el alumno asistió.',
      },
      data.userId,
    );

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
    });

    expect(saved.status).toBe('PRESENT');
    expect(saved.isJustified).toBe(false);
    expect(saved.justification).toBeNull();
    expect(saved.justifiedAt).toBeNull();
    expect(saved.justifiedBy).toBeNull();
  });

  it('conserva la justificación si el estado no cambia', async () => {
    const data = getFixture();

    const attendanceId = data.attendances[0].id;

    await prisma.attendance.update({
      where: { id: attendanceId },

      data: {
        status: 'LATE',

        entryAt: new Date('2026-12-10T13:20:00.000Z'),

        registrationMethod: 'BARCODE',

        isJustified: true,
        justification: 'Motivo médico.',
        justifiedAt: now,
        justifiedBy: data.userId,
      },
    });

    await corrections.correct(
      attendanceId,
      {
        status: 'LATE',
        entryTime: '08:35',
        reason: 'Ajuste de la hora registrada.',
      },
      data.userId,
    );

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
    });

    expect(saved.isJustified).toBe(true);
    expect(saved.justification).toBe('Motivo médico.');
    expect(saved.justifiedAt).toEqual(now);

    expect(saved.entryAt).toEqual(new Date('2026-12-10T13:35:00.000Z'));
  });

  it('cancela una recuperación pendiente al corregir la falta', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    const result = await corrections.correct(
      data.attendances[0].id,
      {
        status: 'PRESENT',
        entryTime: '08:00',
        reason: 'El estudiante sí asistió.',
      },
      data.userId,
    );

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: { id: recovery.id },
    });

    expect(result.status).toBe('PRESENT');

    expect(saved.status).toBe('CANCELLED');
    expect(saved.cancelledAt).toEqual(now);
    expect(saved.cancelledBy).toBe(data.userId);

    expect(saved.cancellationReason).toContain('El estudiante sí asistió.');

    expect(saved.entryAt).toBeNull();
    expect(saved.attendanceStatus).toBeNull();
  });

  it('conserva una recuperación pendiente si la asistencia continúa como falta', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    await corrections.correct(
      data.attendances[0].id,
      {
        status: 'ABSENT',
        observations: 'Falta verificada por administración.',
        reason: 'Actualizar observaciones.',
      },
      data.userId,
    );

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: { id: recovery.id },
    });

    expect(saved.status).toBe('PLANNED');
    expect(saved.cancelledAt).toBeNull();
  });

  it('impide modificar una falta recuperada', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    await recoveries.confirm(recovery.id, data.userId);

    await expect(
      corrections.correct(
        data.attendances[0].id,
        {
          status: 'PRESENT',
          entryTime: '08:00',
          reason: 'Intento de corrección.',
        },
        data.userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const attendance = await prisma.attendance.findUniqueOrThrow({
      where: {
        id: data.attendances[0].id,
      },
    });

    expect(attendance.status).toBe('ABSENT');
    expect(attendance.entryAt).toBeNull();
  });

  it('no genera auditoría ni actualizaciones cuando los datos son iguales', async () => {
    const data = getFixture();

    const original = data.attendances[0];

    const result = await corrections.correct(
      original.id,
      {
        status: 'ABSENT',
        reason: 'Verificación de asistencia.',
      },
      data.userId,
    );

    expect(result.corrected).toBe(false);

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: original.id },
    });

    expect(saved.updatedAt).toEqual(original.updatedAt);

    expect(saved.registrationMethod).toBe('SYSTEM');

    const total = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
        entity: 'Attendance',
      },
    });

    expect(total).toBe(0);
  });

  it('registra los datos anteriores y nuevos en auditoría', async () => {
    const data = getFixture();

    const attendanceId = data.attendances[0].id;

    const reason = 'Registro ordinario omitido.';

    await corrections.correct(
      attendanceId,
      {
        status: 'PRESENT',
        entryTime: '08:00',
        reason,
      },
      data.userId,
    );

    const logs = await prisma.auditLog.findMany({
      where: {
        entity: 'Attendance',
        entityId: attendanceId,
        performedBy: data.userId,
        action: 'ADJUST',
      },
    });

    expect(logs).toHaveLength(1);

    expect(logs[0].previousData).toMatchObject({
      status: 'ABSENT',
      entryAt: null,
      registrationMethod: 'SYSTEM',
    });

    expect(logs[0].newData).toMatchObject({
      status: 'PRESENT',
      registrationMethod: 'MANUAL',
      entryAt: '2026-12-10T13:00:00.000Z',
      correctionReason: reason,
    });

    expect(logs[0].description).toContain(reason);
  });

  it('revierte la corrección y cancelación si falla la auditoría', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    const auditSpy = jest.spyOn(audit, 'log');

    auditSpy
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Fallo de auditoría simulado.'));

    try {
      await expect(
        corrections.correct(
          data.attendances[0].id,
          {
            status: 'PRESENT',
            entryTime: '08:00',
            reason: 'Corrección de asistencia.',
          },
          data.userId,
        ),
      ).rejects.toThrow('Fallo de auditoría simulado.');

      expect(auditSpy).toHaveBeenCalledTimes(2);
    } finally {
      auditSpy.mockRestore();
    }

    const savedAttendance = await prisma.attendance.findUniqueOrThrow({
      where: {
        id: data.attendances[0].id,
      },
    });

    const savedRecovery = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: recovery.id,
      },
    });

    expect(savedAttendance.status).toBe('ABSENT');
    expect(savedAttendance.entryAt).toBeNull();

    expect(savedRecovery.status).toBe('PLANNED');
    expect(savedRecovery.cancellationReason).toBeNull();
    expect(savedRecovery.cancelledAt).toBeNull();
    expect(savedRecovery.cancelledBy).toBeNull();

    const logs = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
      },
    });

    expect(logs).toBe(1);
  });

  it('rechaza una corrección superpuesta con otra recuperación', async () => {
    const data = getFixture();

    await scheduleRecovery();

    const ordinary = await prisma.attendance.create({
      data: {
        studentId: data.student.id,
        enrollmentId: data.enrollment.id,
        actualShiftId: data.afternoonShift.id,

        attendanceDate: new Date('2026-12-14T00:00:00.000Z'),

        status: 'ABSENT',
        registrationMethod: 'SYSTEM',

        scheduledEarlyEntryTime: parseAttendanceTime('13:30'),

        scheduledEntryTime: parseAttendanceTime('14:00'),

        scheduledExitTime: parseAttendanceTime('18:00'),

        appliedToleranceMinutes: 10,
        registeredBy: data.userId,
      },
    });

    await expect(
      corrections.correct(
        ordinary.id,
        {
          status: 'PRESENT',
          entryTime: '14:00',
          reason: 'Intento de corrección.',
        },
        data.userId,
      ),
    ).rejects.toThrow('La corrección se superpone con una recuperación');

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: ordinary.id },
    });

    expect(saved.status).toBe('ABSENT');
  });

  it('rechaza registrar una hora de ingreso futura', async () => {
    const data = getFixture();

    const ordinary = await prisma.attendance.create({
      data: {
        studentId: data.student.id,
        enrollmentId: data.enrollment.id,
        actualShiftId: data.morningShift.id,

        attendanceDate: new Date('2026-12-14T00:00:00.000Z'),

        status: 'ABSENT',
        registrationMethod: 'SYSTEM',
        registeredBy: data.userId,
      },
    });

    await expect(
      corrections.correct(
        ordinary.id,
        {
          status: 'PRESENT',
          entryTime: '16:00',
          reason: 'Intento de corrección.',
        },
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('protege la integridad ante una corrección y confirmación concurrentes', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    const results = await Promise.allSettled([
      corrections.correct(
        data.attendances[0].id,
        {
          status: 'PRESENT',
          entryTime: '08:00',
          reason: 'El alumno sí asistió.',
        },
        data.userId,
      ),

      recoveries.confirm(recovery.id, data.userId),
    ]);

    const successful = results.filter((result) => result.status === 'fulfilled');

    const rejected = results.filter((result) => result.status === 'rejected');

    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const attendance = await prisma.attendance.findUniqueOrThrow({
      where: {
        id: data.attendances[0].id,
      },
    });

    const savedRecovery = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: recovery.id,
      },
    });

    if (savedRecovery.status === 'COMPLETED') {
      expect(attendance.status).toBe('ABSENT');
      expect(attendance.entryAt).toBeNull();

      return;
    }

    expect(savedRecovery.status).toBe('CANCELLED');
    expect(attendance.status).toBe('PRESENT');
    expect(attendance.entryAt).not.toBeNull();
  });

  it('mantiene las restricciones de PostgreSQL para faltas', async () => {
    const data = getFixture();

    const attendanceId = data.attendances[0].id;

    await expect(
      prisma.attendance.update({
        where: { id: attendanceId },

        data: {
          status: 'ABSENT',

          entryAt: new Date('2026-12-10T13:00:00.000Z'),
        },
      }),
    ).rejects.toThrow();

    const saved = await prisma.attendance.findUniqueOrThrow({
      where: { id: attendanceId },
    });

    expect(saved.status).toBe('ABSENT');
    expect(saved.entryAt).toBeNull();
  });
});
