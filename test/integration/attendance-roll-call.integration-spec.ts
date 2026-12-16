import { randomUUID } from 'node:crypto';

import { ConflictException } from '@nestjs/common';

import { Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/database/prisma.service';

import { parseAttendanceTime } from '../../src/modules/attendance/attendance-time.util';

import { updateRollCallAttendances } from '../../src/modules/attendance/attendance-roll-call-update.util';

import { createTestDatabase } from './test-database';

const userId = 'integration-test';

const attendanceDate = new Date('2026-12-14T00:00:00.000Z');

const registeredAt = new Date('2026-12-14T13:30:00.000Z');

const earlyEntryTime = parseAttendanceTime('06:30');
const entryTime = parseAttendanceTime('08:00');
const exitTime = parseAttendanceTime('13:00');

const rollback = new Error('ROLLBACK_TEST');

async function createFixture(tx: Prisma.TransactionClient, total = 3) {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 10);

  const startDate = new Date('2026-12-01T00:00:00.000Z');

  const endDate = new Date('2026-12-31T00:00:00.000Z');

  const period = await tx.academicPeriod.create({
    data: {
      code: `TEST-${suffix}`,
      name: `Periodo de prueba ${suffix}`,
      year: 2026,
      startDate,
      endDate,
      status: 'ACTIVE',
    },
  });

  const cycleType = await tx.cycleType.create({
    data: {
      name: `Tipo de ciclo ${suffix}`,
    },
  });

  const cycle = await tx.cycle.create({
    data: {
      academicPeriodId: period.id,
      cycleTypeId: cycleType.id,
      name: `Ciclo de prueba ${suffix}`,
      startDate,
      endDate,
      status: 'ACTIVE',
      attendanceDays: [1, 2, 3, 4, 5, 6],
    },
  });

  const shift = await tx.shift.create({
    data: {
      code: `T-${suffix}`,
      name: `Turno de prueba ${suffix}`,
      earlyEntryTime,
      startTime: entryTime,
      endTime: exitTime,
      toleranceMinutes: 10,
    },
  });

  const group = await tx.cycleGroup.create({
    data: {
      cycleId: cycle.id,
      name: 'Grupo de prueba',
      shiftId: shift.id,
      modality: 'PRESENTIAL',
    },
  });

  const students = await tx.student.createManyAndReturn({
    data: Array.from({ length: total }, (_, index) => ({
      code: `T${suffix}${index + 1}`,
      firstNames: `Estudiante ${index + 1}`,
      lastNames: 'Prueba',
    })),

    select: {
      id: true,
    },
  });

  const enrollments = await tx.enrollment.createManyAndReturn({
    data: students.map((student) => ({
      studentId: student.id,
      cycleId: cycle.id,
      cycleGroupId: group.id,
      shiftId: shift.id,
      modality: 'PRESENTIAL',

      enrollmentDate: startDate,
      startDate,
      endDate,

      tuitionAmount: 100,
      discountAmount: 0,
      cardAmount: 0,

      status: 'ACTIVE',
    })),

    select: {
      id: true,
      studentId: true,
    },
  });

  const attendances = await tx.attendance.createManyAndReturn({
    data: enrollments.map((enrollment) => ({
      studentId: enrollment.studentId,
      enrollmentId: enrollment.id,
      actualShiftId: shift.id,
      attendanceDate,

      status: 'ABSENT',
      registrationMethod: 'SYSTEM',

      scheduledEarlyEntryTime: earlyEntryTime,
      scheduledEntryTime: entryTime,
      scheduledExitTime: exitTime,
      appliedToleranceMinutes: 10,

      registeredBy: userId,
    })),
  });

  return {
    period,
    cycle,
    group,
    shift,
    students,
    enrollments,
    attendances,
  };
}

describe('Attendance roll call integration', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = await createTestDatabase();
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  async function withRollback(callback: (tx: Prisma.TransactionClient) => Promise<void>) {
    try {
      await prisma.$transaction(
        async (tx) => {
          await callback(tx);

          throw rollback;
        },
        {
          timeout: 20000,
        },
      );
    } catch (error) {
      if (error !== rollback) {
        throw error;
      }
    }
  }

  it('actualiza diferentes estados en una operación masiva', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx);

      const result = await updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: attendances[0].id,
            status: 'PRESENT',
            observations: null,
          },
          {
            attendanceId: attendances[1].id,
            status: 'LATE',
            observations: 'Llegó tarde.',
          },
          {
            attendanceId: attendances[2].id,
            status: 'ABSENT',
            observations: 'No asistió.',
          },
        ],
        registeredAt,
        userId,
      );

      expect(result).toBe(3);

      const saved = await tx.attendance.findMany({
        where: {
          id: {
            in: attendances.map((item) => item.id),
          },
        },
      });

      const byId = new Map(saved.map((item) => [item.id, item]));

      expect(byId.get(attendances[0].id)?.status).toBe('PRESENT');

      expect(byId.get(attendances[1].id)?.status).toBe('LATE');

      expect(byId.get(attendances[2].id)?.status).toBe('ABSENT');

      for (const attendance of saved) {
        expect(attendance.registrationMethod).toBe('BULK');
        expect(attendance.registeredBy).toBe(userId);
      }
    });
  });

  it('registra la hora del pase de lista para presentes y tardanzas', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 2);

      await updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: attendances[0].id,
            status: 'PRESENT',
            observations: null,
          },
          {
            attendanceId: attendances[1].id,
            status: 'LATE',
            observations: null,
          },
        ],
        registeredAt,
        userId,
      );

      const saved = await tx.attendance.findMany({
        where: {
          id: {
            in: attendances.map((item) => item.id),
          },
        },
      });

      for (const attendance of saved) {
        expect(attendance.entryAt).toEqual(registeredAt);
      }
    });
  });

  it('mantiene la hora de ingreso nula para faltas', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 1);

      await updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: attendances[0].id,
            status: 'ABSENT',
            observations: 'Falta confirmada.',
          },
        ],
        registeredAt,
        userId,
      );

      const saved = await tx.attendance.findUniqueOrThrow({
        where: {
          id: attendances[0].id,
        },
      });

      expect(saved.status).toBe('ABSENT');
      expect(saved.entryAt).toBeNull();
      expect(saved.observations).toBe('Falta confirmada.');
    });
  });

  it('conserva los horarios históricos', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 1);

      const original = attendances[0];

      await updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: original.id,
            status: 'LATE',
            observations: null,
          },
        ],
        registeredAt,
        userId,
      );

      const saved = await tx.attendance.findUniqueOrThrow({
        where: {
          id: original.id,
        },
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
  });

  it('protege las asistencias registradas por código de barras', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 1);

      const attendanceId = attendances[0].id;

      await tx.attendance.update({
        where: {
          id: attendanceId,
        },

        data: {
          status: 'PRESENT',
          registrationMethod: 'BARCODE',
          entryAt: registeredAt,
        },
      });

      await expect(
        updateRollCallAttendances(
          tx,
          [
            {
              attendanceId,
              status: 'ABSENT',
              observations: null,
            },
          ],
          registeredAt,
          userId,
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const saved = await tx.attendance.findUniqueOrThrow({
        where: {
          id: attendanceId,
        },
      });

      expect(saved.status).toBe('PRESENT');
      expect(saved.registrationMethod).toBe('BARCODE');
    });
  });

  it('protege las faltas justificadas', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 1);

      const attendanceId = attendances[0].id;

      await tx.attendance.update({
        where: {
          id: attendanceId,
        },

        data: {
          isJustified: true,
          justification: 'Motivo médico.',
          justifiedAt: registeredAt,
          justifiedBy: userId,
        },
      });

      await expect(
        updateRollCallAttendances(
          tx,
          [
            {
              attendanceId,
              status: 'PRESENT',
              observations: null,
            },
          ],
          registeredAt,
          userId,
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const saved = await tx.attendance.findUniqueOrThrow({
        where: {
          id: attendanceId,
        },
      });

      expect(saved.status).toBe('ABSENT');
      expect(saved.isJustified).toBe(true);
      expect(saved.justification).toBe('Motivo médico.');
    });
  });

  it('protege las faltas con recuperación programada', async () => {
    await withRollback(async (tx) => {
      const { attendances, cycle, group, shift } = await createFixture(tx, 1);

      const attendanceId = attendances[0].id;

      await tx.attendanceRecovery.create({
        data: {
          attendanceId,
          cycleId: cycle.id,
          cycleGroupId: group.id,
          shiftId: shift.id,

          recoveryDate: new Date('2026-12-15T00:00:00.000Z'),

          status: 'PLANNED',
          registeredBy: userId,
        },
      });

      await expect(
        updateRollCallAttendances(
          tx,
          [
            {
              attendanceId,
              status: 'LATE',
              observations: null,
            },
          ],
          registeredAt,
          userId,
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const saved = await tx.attendance.findUniqueOrThrow({
        where: {
          id: attendanceId,
        },
      });

      expect(saved.status).toBe('ABSENT');
    });
  });

  it('conserva observaciones con comillas y caracteres especiales', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 1);

      const observations = `El alumno indicó: "Llegué tarde". O'Brien; --`;

      await updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: attendances[0].id,
            status: 'LATE',
            observations,
          },
        ],
        registeredAt,
        userId,
      );

      const saved = await tx.attendance.findUniqueOrThrow({
        where: {
          id: attendances[0].id,
        },
      });

      expect(saved.observations).toBe(observations);
    });
  });

  it('revierte toda la operación si una asistencia está protegida', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 2);

      const firstId = attendances[0].id;
      const secondId = attendances[1].id;

      await tx.attendance.update({
        where: {
          id: secondId,
        },

        data: {
          status: 'PRESENT',
          registrationMethod: 'BARCODE',
          entryAt: registeredAt,
        },
      });

      await tx.$executeRaw`SAVEPOINT roll_call_test`;

      try {
        await expect(
          updateRollCallAttendances(
            tx,
            [
              {
                attendanceId: firstId,
                status: 'LATE',
                observations: null,
              },
              {
                attendanceId: secondId,
                status: 'ABSENT',
                observations: null,
              },
            ],
            registeredAt,
            userId,
          ),
        ).rejects.toBeInstanceOf(ConflictException);
      } finally {
        await tx.$executeRaw`
          ROLLBACK TO SAVEPOINT roll_call_test
        `;

        await tx.$executeRaw`
          RELEASE SAVEPOINT roll_call_test
        `;
      }

      const first = await tx.attendance.findUniqueOrThrow({
        where: {
          id: firstId,
        },
      });

      const second = await tx.attendance.findUniqueOrThrow({
        where: {
          id: secondId,
        },
      });

      expect(first.status).toBe('ABSENT');
      expect(first.registrationMethod).toBe('SYSTEM');
      expect(first.entryAt).toBeNull();

      expect(second.status).toBe('PRESENT');
      expect(second.registrationMethod).toBe('BARCODE');
    });
  });

  it('actualiza 100 asistencias en una operación masiva', async () => {
    await withRollback(async (tx) => {
      const { attendances } = await createFixture(tx, 100);

      const result = await updateRollCallAttendances(
        tx,
        attendances.map((attendance) => ({
          attendanceId: attendance.id,
          status: 'PRESENT' as const,
          observations: null,
        })),
        registeredAt,
        userId,
      );

      expect(result).toBe(100);

      const updated = await tx.attendance.count({
        where: {
          id: {
            in: attendances.map((item) => item.id),
          },

          status: 'PRESENT',
          registrationMethod: 'BULK',
        },
      });

      expect(updated).toBe(100);
    });
  });
});
