import { randomUUID } from 'node:crypto';

import { PrismaService } from '../../../src/database/prisma.service';

import { parseAttendanceTime } from '../../../src/modules/attendance/attendance-time.util';

export async function createRecoveryFixture(prisma: PrismaService) {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 10);

  const userId = `integration-${suffix}`;

  const startDate = new Date('2026-12-01T00:00:00.000Z');
  const endDate = new Date('2026-12-31T00:00:00.000Z');

  const fixture = await prisma.$transaction(async (tx) => {
    const period = await tx.academicPeriod.create({
      data: {
        code: `TEST-${suffix}`,
        name: `Periodo ${suffix}`,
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
        name: `Ciclo ${suffix}`,
        startDate,
        endDate,
        status: 'ACTIVE',
        attendanceDays: [1, 2, 3, 4, 5, 6],
      },
    });

    const morningShift = await tx.shift.create({
      data: {
        code: `M-${suffix}`,
        name: `Mañana ${suffix}`,
        earlyEntryTime: parseAttendanceTime('06:30'),
        startTime: parseAttendanceTime('08:00'),
        endTime: parseAttendanceTime('13:00'),
        toleranceMinutes: 10,
      },
    });

    const afternoonShift = await tx.shift.create({
      data: {
        code: `T-${suffix}`,
        name: `Tarde ${suffix}`,
        earlyEntryTime: parseAttendanceTime('13:30'),
        startTime: parseAttendanceTime('14:00'),
        endTime: parseAttendanceTime('18:00'),
        toleranceMinutes: 10,
      },
    });

    const morningGroup = await tx.cycleGroup.create({
      data: {
        cycleId: cycle.id,
        shiftId: morningShift.id,
        name: 'Grupo mañana',
        modality: 'PRESENTIAL',
      },
    });

    const afternoonGroup = await tx.cycleGroup.create({
      data: {
        cycleId: cycle.id,
        shiftId: afternoonShift.id,
        name: 'Grupo tarde',
        modality: 'PRESENTIAL',
      },
    });

    const student = await tx.student.create({
      data: {
        code: `T${suffix}`,
        firstNames: 'Juan',
        lastNames: 'Prueba',
      },
    });

    const enrollment = await tx.enrollment.create({
      data: {
        studentId: student.id,
        cycleId: cycle.id,
        cycleGroupId: morningGroup.id,
        shiftId: morningShift.id,
        modality: 'PRESENTIAL',

        enrollmentDate: startDate,
        startDate,
        endDate,

        tuitionAmount: 100,
        discountAmount: 0,
        cardAmount: 0,

        status: 'ACTIVE',
      },
    });

    const attendances = await tx.attendance.createManyAndReturn({
      data: ['2026-12-10', '2026-12-11'].map((date) => ({
        studentId: student.id,
        enrollmentId: enrollment.id,
        actualShiftId: morningShift.id,

        attendanceDate: new Date(`${date}T00:00:00.000Z`),

        status: 'ABSENT' as const,
        registrationMethod: 'SYSTEM' as const,

        scheduledEarlyEntryTime: parseAttendanceTime('06:30'),

        scheduledEntryTime: parseAttendanceTime('08:00'),

        scheduledExitTime: parseAttendanceTime('13:00'),

        appliedToleranceMinutes: 10,
        registeredBy: userId,
      })),
    });

    attendances.sort(
      (first, second) => first.attendanceDate.getTime() - second.attendanceDate.getTime(),
    );

    return {
      period,
      cycleType,
      cycle,
      morningShift,
      afternoonShift,
      morningGroup,
      afternoonGroup,
      student,
      enrollment,
      attendances,
      userId,
    };
  });

  return fixture;
}

export type RecoveryFixture = Awaited<ReturnType<typeof createRecoveryFixture>>;

export async function deleteRecoveryFixture(prisma: PrismaService, fixture: RecoveryFixture) {
  const [database] = await prisma.$queryRaw<{ name: string }[]>`
    SELECT current_database() AS name
  `;

  if (database?.name !== 'preadixdb_v2_test') {
    throw new Error('La limpieza solo está permitida en la base de pruebas.');
  }

  await prisma.$transaction(async (tx) => {
    await tx.attendanceRecovery.deleteMany({
      where: {
        attendance: {
          studentId: fixture.student.id,
        },
      },
    });

    await tx.auditLog.deleteMany({
      where: {
        performedBy: fixture.userId,
      },
    });

    await tx.attendance.deleteMany({
      where: {
        studentId: fixture.student.id,
      },
    });

    await tx.enrollment.delete({
      where: {
        id: fixture.enrollment.id,
      },
    });

    await tx.student.delete({
      where: {
        id: fixture.student.id,
      },
    });

    await tx.cycleGroup.deleteMany({
      where: {
        id: {
          in: [fixture.morningGroup.id, fixture.afternoonGroup.id],
        },
      },
    });

    await tx.shift.deleteMany({
      where: {
        id: {
          in: [fixture.morningShift.id, fixture.afternoonShift.id],
        },
      },
    });

    await tx.cycle.delete({
      where: {
        id: fixture.cycle.id,
      },
    });

    await tx.cycleType.delete({
      where: {
        id: fixture.cycleType.id,
      },
    });

    await tx.academicPeriod.delete({
      where: {
        id: fixture.period.id,
      },
    });
  });
}
