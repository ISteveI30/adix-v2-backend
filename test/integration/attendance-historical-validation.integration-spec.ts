import { ConflictException } from '@nestjs/common';

import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';

import { AttendanceReconciliationService } from '../../src/modules/attendance/attendance-reconciliation.service';
import { AttendanceRegularizationService } from '../../src/modules/attendance/attendance-regularization.service';

import { parseAttendanceTime } from '../../src/modules/attendance/attendance-time.util';

import { createTestDatabase } from './test-database';

import {
  createRecoveryFixture,
  deleteRecoveryFixture,
  type RecoveryFixture,
} from './fixtures/attendance-recovery.fixture';

describe('Attendance historical validation integration', () => {
  let prisma: PrismaService;

  let reconciliation: AttendanceReconciliationService;
  let regularization: AttendanceRegularizationService;

  let fixture: RecoveryFixture | undefined;

  const settingKey = 'attendance_control_start_date';

  const historicalDate = new Date('2026-12-01T12:00:00.000Z');

  const attendanceDate = new Date('2026-12-12T00:00:00.000Z');

  const dayStart = new Date('2026-12-12T05:00:00.000Z');

  const now = new Date('2026-12-14T19:05:00.000Z');

  beforeAll(async () => {
    prisma = await createTestDatabase();

    const audit = new AuditService(prisma);

    reconciliation = new AttendanceReconciliationService(prisma);

    regularization = new AttendanceRegularizationService(prisma, audit);

    const setting = await prisma.setting.findUnique({
      where: {
        key: settingKey,
      },
    });

    if (setting) {
      throw new Error('La configuración histórica ya existe en la base de pruebas.');
    }
  });

  beforeEach(async () => {
    fixture = undefined;

    fixture = await createRecoveryFixture(prisma);

    const data = getFixture();

    const timestamps = {
      createdAt: historicalDate,
      updatedAt: historicalDate,
    };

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

    await prisma.$transaction(async (tx) => {
      await tx.setting.create({
        data: {
          key: settingKey,
          value: '2026-12-01',
          category: 'ATTENDANCE',
          updatedBy: data.userId,
        },
      });

      await tx.academicPeriod.update({
        where: {
          id: data.period.id,
        },
        data: timestamps,
      });

      await tx.cycle.update({
        where: {
          id: data.cycle.id,
        },
        data: timestamps,
      });

      await tx.cycleGroup.updateMany({
        where: {
          id: {
            in: [data.morningGroup.id, data.afternoonGroup.id],
          },
        },
        data: timestamps,
      });

      await tx.shift.updateMany({
        where: {
          id: {
            in: [data.morningShift.id, data.afternoonShift.id],
          },
        },
        data: timestamps,
      });

      await tx.student.update({
        where: {
          id: data.student.id,
        },
        data: timestamps,
      });

      await tx.enrollment.update({
        where: {
          id: data.enrollment.id,
        },
        data: timestamps,
      });
    });
  });

  afterEach(async () => {
    jest.useRealTimers();

    if (!fixture) {
      return;
    }

    const [database] = await prisma.$queryRaw<{ name: string }[]>`
      SELECT current_database() AS name
    `;

    if (database?.name !== 'preadixdb_v2_test') {
      throw new Error('La limpieza solo está permitida en la base de pruebas.');
    }

    await prisma.setting.deleteMany({
      where: {
        key: settingKey,
        updatedBy: fixture.userId,
      },
    });

    await prisma.academicCalendar.deleteMany({
      where: {
        academicPeriodId: fixture.period.id,
      },
    });

    await prisma.cycleGroupSchedule.deleteMany({
      where: {
        cycleGroupId: {
          in: [fixture.morningGroup.id, fixture.afternoonGroup.id],
        },
      },
    });

    await prisma.enrollment.deleteMany({
      where: {
        studentId: fixture.student.id,

        id: {
          not: fixture.enrollment.id,
        },
      },
    });

    await deleteRecoveryFixture(prisma, fixture);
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

  function queryPending() {
    const data = getFixture();

    return reconciliation.findPending({
      academicPeriodId: data.period.id,
      dateFrom: '2026-12-12',
      dateTo: '2026-12-12',
      page: 1,
      limit: 20,
    });
  }

  function saveRegularization() {
    const data = getFixture();

    return regularization.save(
      {
        date: '2026-12-12',
        reason: 'Verificación del registro físico.',

        items: [
          {
            enrollmentId: data.enrollment.id,
            status: 'ABSENT',
          },
        ],
      },
      data.userId,
    );
  }

  async function expectHistoricalReview(reason: string) {
    const data = getFixture();

    const result = await queryPending();

    const row = result.data.find((item) => item.enrollmentId === data.enrollment.id);

    expect(row).toBeDefined();

    expect(row?.reviewStatus).toBe('HISTORY_REVIEW');

    expect(row?.reviewReason).toBe(reason);

    await expect(saveRegularization()).rejects.toThrow();

    const total = await prisma.attendance.count({
      where: {
        studentId: data.student.id,
        attendanceDate,
      },
    });

    expect(total).toBe(0);
  }

  async function expectRegularizable() {
    const result = await queryPending();

    expect(result.summary.pending).toBe(1);
    expect(result.summary.historyReview).toBe(0);

    expect(result.data[0].reviewStatus).toBe('PENDING');

    const saved = await saveRegularization();

    expect(saved.created).toBe(1);

    const after = await queryPending();

    expect(after.summary.total).toBe(0);
  }

  it('permite regularizar cuando ambos servicios consideran estable el historial', async () => {
    await expectRegularizable();
  });

  it('detecta cambios realizados al inicio del día evaluado', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        updatedAt: dayStart,
      },
    });

    await expectHistoricalReview('La matrícula tuvo cambios posteriores.');
  });

  it('permite cambios realizados antes del inicio del día', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        updatedAt: new Date(dayStart.getTime() - 1),
      },
    });

    await expectRegularizable();
  });

  it('detecta modificaciones posteriores del estudiante', async () => {
    const data = getFixture();

    await prisma.student.update({
      where: {
        id: data.student.id,
      },

      data: {
        updatedAt: now,
      },
    });

    await expectHistoricalReview('El estudiante tuvo cambios posteriores.');
  });

  it('detecta modificaciones posteriores del grupo', async () => {
    const data = getFixture();

    await prisma.cycleGroup.update({
      where: {
        id: data.morningGroup.id,
      },

      data: {
        updatedAt: now,
      },
    });

    await expectHistoricalReview('El grupo tuvo cambios posteriores.');
  });

  it('detecta modificaciones posteriores del periodo académico', async () => {
    const data = getFixture();

    await prisma.academicPeriod.update({
      where: {
        id: data.period.id,
      },

      data: {
        updatedAt: now,
      },
    });

    await expectHistoricalReview('El periodo tuvo cambios posteriores.');
  });

  it('detecta una matrícula que dejó de estar activa', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        status: 'WITHDRAWN',
        closedDate: attendanceDate,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('La matrícula ya no está activa.');
  });

  it('detecta un ciclo finalizado', async () => {
    const data = getFixture();

    await prisma.cycle.update({
      where: {
        id: data.cycle.id,
      },

      data: {
        status: 'FINISHED',
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('El ciclo ya no está activo.');
  });

  it('detecta un periodo académico cerrado', async () => {
    const data = getFixture();

    await prisma.academicPeriod.update({
      where: {
        id: data.period.id,
      },

      data: {
        status: 'CLOSED',
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('El periodo ya no está activo.');
  });

  it('detecta estudiantes inactivos', async () => {
    const data = getFixture();

    await prisma.student.update({
      where: {
        id: data.student.id,
      },

      data: {
        isActive: false,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('El estudiante está inactivo.');
  });

  it('detecta grupos inactivos', async () => {
    const data = getFixture();

    await prisma.cycleGroup.update({
      where: {
        id: data.morningGroup.id,
      },

      data: {
        isActive: false,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('El grupo está inactivo.');
  });

  it('detecta turnos inactivos', async () => {
    const data = getFixture();

    await prisma.shift.update({
      where: {
        id: data.morningShift.id,
      },

      data: {
        isActive: false,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('El turno está inactivo.');
  });

  it('detecta inconsistencias entre el turno de matrícula y el turno del grupo', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        shiftId: data.afternoonShift.id,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('Existe una inconsistencia en la asignación del turno.');
  });

  it('detecta una modalidad no configurada', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        modality: null,
        updatedAt: historicalDate,
      },
    });

    await prisma.cycleGroup.update({
      where: {
        id: data.morningGroup.id,
      },

      data: {
        modality: null,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('La modalidad no está configurada.');
  });

  it('detecta matrículas presenciales sin turno asignado', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        modality: 'PRESENTIAL',
        shiftId: null,
        updatedAt: historicalDate,
      },
    });

    await prisma.cycleGroup.update({
      where: {
        id: data.morningGroup.id,
      },

      data: {
        shiftId: null,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('No existe un turno verificable.');
  });

  it('detecta horarios incompletos', async () => {
    const data = getFixture();

    await prisma.shift.update({
      where: {
        id: data.morningShift.id,
      },

      data: {
        earlyEntryTime: null,
        startTime: null,
        endTime: null,
        updatedAt: historicalDate,
      },
    });

    await prisma.cycleGroup.update({
      where: {
        id: data.morningGroup.id,
      },

      data: {
        earlyEntryTime: null,
        entryTime: null,
        exitTime: null,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('El horario está incompleto.');
  });

  it('detecta tolerancias mayores a la duración del horario', async () => {
    const data = getFixture();

    await prisma.cycleGroup.update({
      where: {
        id: data.morningGroup.id,
      },

      data: {
        toleranceMinutes: 360,
        updatedAt: historicalDate,
      },
    });

    await expectHistoricalReview('El horario o la tolerancia no son válidos.');
  });

  it('detecta modificaciones posteriores del horario particular', async () => {
    const data = getFixture();

    await prisma.cycleGroupSchedule.create({
      data: {
        cycleGroupId: data.morningGroup.id,
        dayOfWeek: 6,

        earlyEntryTime: parseAttendanceTime('07:30'),

        entryTime: parseAttendanceTime('08:00'),

        exitTime: parseAttendanceTime('12:00'),

        toleranceMinutes: 10,

        createdAt: historicalDate,
        updatedAt: now,
      },
    });

    await expectHistoricalReview('El horario tuvo cambios posteriores.');
  });

  it('detecta recuperaciones superpuestas al horario ordinario', async () => {
    const data = getFixture();

    await prisma.attendanceRecovery.create({
      data: {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.morningGroup.id,
        shiftId: data.morningShift.id,

        recoveryDate: attendanceDate,
        status: 'PLANNED',

        scheduledEarlyEntryTime: parseAttendanceTime('06:30'),

        scheduledEntryTime: parseAttendanceTime('08:00'),

        scheduledExitTime: parseAttendanceTime('13:00'),

        appliedToleranceMinutes: 10,

        registeredBy: data.userId,
      },
    });

    await expectHistoricalReview('El horario se superpone con una recuperación.');
  });

  it('permite regularizar cuando la recuperación corresponde a otro turno', async () => {
    const data = getFixture();

    await prisma.attendanceRecovery.create({
      data: {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.afternoonGroup.id,
        shiftId: data.afternoonShift.id,

        recoveryDate: attendanceDate,
        status: 'PLANNED',

        scheduledEarlyEntryTime: parseAttendanceTime('13:30'),

        scheduledEntryTime: parseAttendanceTime('14:00'),

        scheduledExitTime: parseAttendanceTime('18:00'),

        appliedToleranceMinutes: 10,

        registeredBy: data.userId,
      },
    });

    await expectRegularizable();
  });

  it('ignora recuperaciones canceladas', async () => {
    const data = getFixture();

    await prisma.attendanceRecovery.create({
      data: {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.morningGroup.id,
        shiftId: data.morningShift.id,

        recoveryDate: attendanceDate,
        status: 'CANCELLED',

        scheduledEarlyEntryTime: parseAttendanceTime('06:30'),

        scheduledEntryTime: parseAttendanceTime('08:00'),

        scheduledExitTime: parseAttendanceTime('13:00'),

        appliedToleranceMinutes: 10,

        registeredBy: data.userId,

        cancellationReason: 'Recuperación cancelada.',

        cancelledBy: data.userId,
        cancelledAt: now,
      },
    });

    await expectRegularizable();
  });

  it('permite regularizar una asistencia virtual sin turno', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        modality: 'VIRTUAL',
        shiftId: null,
        cycleGroupId: null,
        updatedAt: historicalDate,
      },
    });

    await expectRegularizable();
  });

  it('impide regularizar cuando la información cambia después de consultar', async () => {
    const data = getFixture();

    const before = await queryPending();

    expect(before.summary.pending).toBe(1);

    await prisma.shift.update({
      where: {
        id: data.morningShift.id,
      },

      data: {
        toleranceMinutes: 20,
        updatedAt: now,
      },
    });

    await expect(saveRegularization()).rejects.toBeInstanceOf(ConflictException);

    const after = await queryPending();

    expect(after.summary.pending).toBe(0);
    expect(after.summary.historyReview).toBe(1);

    const saved = await prisma.attendance.count({
      where: {
        studentId: data.student.id,
        attendanceDate,
      },
    });

    expect(saved).toBe(0);
  });

  it('detecta matrículas con intervalos históricos superpuestos incluso cuando se filtra por grupo', async () => {
    const data = getFixture();

    await prisma.enrollment.create({
      data: {
        studentId: data.student.id,
        cycleId: data.cycle.id,
        cycleGroupId: data.afternoonGroup.id,
        shiftId: data.afternoonShift.id,
        modality: 'PRESENTIAL',

        enrollmentDate: new Date('2026-12-01T00:00:00.000Z'),

        startDate: new Date('2026-12-01T00:00:00.000Z'),

        endDate: new Date('2026-12-31T00:00:00.000Z'),

        closedDate: new Date('2026-12-15T00:00:00.000Z'),

        tuitionAmount: '100.00',
        discountAmount: '0.00',
        cardAmount: '0.00',

        status: 'WITHDRAWN',

        createdAt: historicalDate,
        updatedAt: historicalDate,
      },
    });

    const result = await reconciliation.findPending({
      academicPeriodId: data.period.id,
      cycleId: data.cycle.id,
      cycleGroupId: data.morningGroup.id,
      dateFrom: '2026-12-12',
      dateTo: '2026-12-12',
      page: 1,
      limit: 20,
    });

    expect(result.summary.total).toBe(1);
    expect(result.summary.pending).toBe(0);
    expect(result.summary.historyReview).toBe(1);

    expect(result.data[0].reviewReason).toBe('La asignación histórica de matrícula no es única.');

    await expect(saveRegularization()).rejects.toBeInstanceOf(ConflictException);
  });
});
