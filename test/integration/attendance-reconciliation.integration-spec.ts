import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../src/database/prisma.service';

import { AttendanceReconciliationService } from '../../src/modules/attendance/attendance-reconciliation.service';

import { QueryAttendanceReconciliationDto } from '../../src/modules/attendance/dto/attendance-reconciliation.dto';

import { createTestDatabase } from './test-database';

import {
  createRecoveryFixture,
  deleteRecoveryFixture,
  type RecoveryFixture,
} from './fixtures/attendance-recovery.fixture';

describe('Attendance reconciliation integration', () => {
  let prisma: PrismaService;
  let service: AttendanceReconciliationService;

  let fixture: RecoveryFixture | undefined;

  const settingKey = 'attendance_control_start_date';

  const now = new Date('2026-12-14T19:05:00.000Z');

  const historicalDate = new Date('2026-12-01T12:00:00.000Z');

  beforeAll(async () => {
    prisma = await createTestDatabase();

    service = new AttendanceReconciliationService(prisma);

    const existingSetting = await prisma.setting.findUnique({
      where: {
        key: settingKey,
      },
    });

    if (existingSetting) {
      throw new Error(
        'La configuración de conciliación ya existe en la base de pruebas. Verifica los datos antes de continuar.',
      );
    }
  });

  beforeEach(async () => {
    fixture = undefined;

    fixture = await createRecoveryFixture(prisma);

    const data = getFixture();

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

        data: {
          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
      });

      await tx.cycle.update({
        where: {
          id: data.cycle.id,
        },

        data: {
          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
      });

      await tx.cycleGroup.updateMany({
        where: {
          id: {
            in: [data.morningGroup.id, data.afternoonGroup.id],
          },
        },

        data: {
          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
      });

      await tx.shift.updateMany({
        where: {
          id: {
            in: [data.morningShift.id, data.afternoonShift.id],
          },
        },

        data: {
          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
      });

      await tx.student.update({
        where: {
          id: data.student.id,
        },

        data: {
          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
      });

      await tx.enrollment.update({
        where: {
          id: data.enrollment.id,
        },

        data: {
          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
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

  function getDto(
    overrides: Partial<QueryAttendanceReconciliationDto> = {},
  ): QueryAttendanceReconciliationDto {
    const data = getFixture();

    return {
      academicPeriodId: data.period.id,
      dateFrom: '2026-12-12',
      dateTo: '2026-12-12',
      page: 1,
      limit: 20,

      ...overrides,
    };
  }

  it('identifica una asistencia histórica pendiente', async () => {
    const data = getFixture();

    const result = await service.findPending(getDto());

    expect(result.summary.total).toBe(1);
    expect(result.summary.pending).toBe(1);
    expect(result.summary.historyReview).toBe(0);

    expect(result.data).toHaveLength(1);

    expect(result.data[0]).toMatchObject({
      studentId: data.student.id,
      studentCode: data.student.code,
      enrollmentId: data.enrollment.id,
      cycleId: data.cycle.id,
      cycleGroupId: data.morningGroup.id,
      shiftId: data.morningShift.id,

      attendanceDate: '2026-12-12',
      reviewStatus: 'PENDING',
    });
  });

  it('excluye fechas con asistencias registradas', async () => {
    const result = await service.findPending(
      getDto({
        dateFrom: '2026-12-10',
        dateTo: '2026-12-12',
      }),
    );

    expect(result.summary.total).toBe(1);

    expect(result.data.map((row) => row.attendanceDate)).toEqual(['2026-12-12']);
  });

  it('excluye domingos sin clases programadas', async () => {
    const result = await service.findPending(
      getDto({
        dateFrom: '2026-12-13',
        dateTo: '2026-12-13',
      }),
    );

    expect(result.summary.total).toBe(0);
    expect(result.data).toHaveLength(0);
  });

  it('excluye feriados registrados antes de la fecha evaluada', async () => {
    const data = getFixture();

    await prisma.academicCalendar.create({
      data: {
        academicPeriodId: data.period.id,

        eventDate: new Date('2026-12-12T00:00:00.000Z'),

        eventType: 'HOLIDAY',
        title: 'Feriado de prueba',
        requiresAttendance: false,

        createdAt: historicalDate,
        updatedAt: historicalDate,
      },
    });

    const result = await service.findPending(getDto());

    expect(result.summary.total).toBe(0);
    expect(result.data).toHaveLength(0);
  });

  it('incluye domingos con clases extraordinarias', async () => {
    const data = getFixture();

    await prisma.academicCalendar.create({
      data: {
        academicPeriodId: data.period.id,
        cycleId: data.cycle.id,

        eventDate: new Date('2026-12-13T00:00:00.000Z'),

        eventType: 'SPECIAL_CLASS',
        title: 'Clase extraordinaria',
        requiresAttendance: true,

        createdAt: historicalDate,
        updatedAt: historicalDate,
      },
    });

    const result = await service.findPending(
      getDto({
        dateFrom: '2026-12-13',
        dateTo: '2026-12-13',
      }),
    );

    expect(result.summary.pending).toBe(1);

    expect(result.data[0].attendanceDate).toBe('2026-12-13');
  });

  it('prioriza eventos específicos sobre eventos generales', async () => {
    const data = getFixture();

    const eventDate = new Date('2026-12-12T00:00:00.000Z');

    await prisma.academicCalendar.createMany({
      data: [
        {
          academicPeriodId: data.period.id,
          cycleId: null,

          eventDate,
          eventType: 'HOLIDAY',
          title: 'Feriado general',
          requiresAttendance: false,

          createdAt: historicalDate,
          updatedAt: historicalDate,
        },

        {
          academicPeriodId: data.period.id,
          cycleId: data.cycle.id,

          eventDate,
          eventType: 'SPECIAL_CLASS',
          title: 'Clase autorizada',
          requiresAttendance: true,

          createdAt: historicalDate,
          updatedAt: historicalDate,
        },
      ],
    });

    const result = await service.findPending(getDto());

    expect(result.summary.pending).toBe(1);

    expect(result.data[0].reviewStatus).toBe('PENDING');
  });

  it('requiere revisión cuando la matrícula cambió posteriormente', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        updatedAt: now,
      },
    });

    const result = await service.findPending(getDto());

    expect(result.summary.pending).toBe(0);
    expect(result.summary.historyReview).toBe(1);

    expect(result.data[0]).toMatchObject({
      reviewStatus: 'HISTORY_REVIEW',
      reviewReason: 'La matrícula tuvo cambios posteriores.',
    });
  });

  it('requiere revisión cuando el turno cambió posteriormente', async () => {
    const data = getFixture();

    await prisma.shift.update({
      where: {
        id: data.morningShift.id,
      },

      data: {
        toleranceMinutes: 15,
        updatedAt: now,
      },
    });

    const result = await service.findPending(getDto());

    expect(result.summary.historyReview).toBe(1);

    expect(result.data[0].reviewReason).toBe('El turno tuvo cambios posteriores.');
  });

  it('requiere revisión cuando el calendario fue modificado posteriormente', async () => {
    const data = getFixture();

    await prisma.academicCalendar.create({
      data: {
        academicPeriodId: data.period.id,

        eventDate: new Date('2026-12-12T00:00:00.000Z'),

        eventType: 'SUSPENSION',
        title: 'Suspensión registrada posteriormente',
        requiresAttendance: false,

        createdAt: now,
        updatedAt: now,
      },
    });

    const result = await service.findPending(getDto());

    expect(result.summary.pending).toBe(0);
    expect(result.summary.historyReview).toBe(1);

    expect(result.data[0].reviewReason).toBe('El calendario tuvo cambios posteriores.');
  });

  it('aplica filtros de ciclo, grupo y estudiante', async () => {
    const data = getFixture();

    const matching = await service.findPending(
      getDto({
        cycleId: data.cycle.id,
        cycleGroupId: data.morningGroup.id,
        search: data.student.code,
      }),
    );

    expect(matching.summary.total).toBe(1);

    const otherGroup = await service.findPending(
      getDto({
        cycleId: data.cycle.id,
        cycleGroupId: data.afternoonGroup.id,
      }),
    );

    expect(otherGroup.summary.total).toBe(0);

    const otherStudent = await service.findPending(
      getDto({
        search: 'ESTUDIANTE-INEXISTENTE',
      }),
    );

    expect(otherStudent.summary.total).toBe(0);
  });

  it('mantiene los totales al paginar resultados', async () => {
    const first = await service.findPending(
      getDto({
        dateFrom: '2026-12-07',
        dateTo: '2026-12-12',
        page: 1,
        limit: 2,
      }),
    );

    expect(first.summary.total).toBe(4);
    expect(first.meta.total).toBe(4);
    expect(first.meta.totalPages).toBe(2);
    expect(first.meta.hasNextPage).toBe(true);

    expect(first.data.map((row) => row.attendanceDate)).toEqual(['2026-12-12', '2026-12-09']);

    const second = await service.findPending(
      getDto({
        dateFrom: '2026-12-07',
        dateTo: '2026-12-12',
        page: 2,
        limit: 2,
      }),
    );

    expect(second.meta.total).toBe(4);
    expect(second.meta.hasNextPage).toBe(false);
    expect(second.meta.hasPreviousPage).toBe(true);

    expect(second.data.map((row) => row.attendanceDate)).toEqual(['2026-12-08', '2026-12-07']);
  });

  it('rechaza consultas anteriores al inicio del control', async () => {
    await expect(
      service.findPending(
        getDto({
          dateFrom: '2026-11-30',
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza consultas que incluyen el día actual', async () => {
    await expect(
      service.findPending(
        getDto({
          dateTo: '2026-12-14',
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza periodos académicos inexistentes', async () => {
    await expect(
      service.findPending(
        getDto({
          academicPeriodId: 2147483647,
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza consultas sin configuración de inicio', async () => {
    const data = getFixture();

    await prisma.setting.deleteMany({
      where: {
        key: settingKey,
        updatedBy: data.userId,
      },
    });

    await expect(service.findPending(getDto())).rejects.toBeInstanceOf(ConflictException);
  });

  it('no crea asistencias ni auditorías durante la consulta', async () => {
    const data = getFixture();

    const attendanceBefore = await prisma.attendance.count({
      where: {
        studentId: data.student.id,
      },
    });

    const auditBefore = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
      },
    });

    await service.findPending(
      getDto({
        dateFrom: '2026-12-01',
        dateTo: '2026-12-13',
      }),
    );

    const attendanceAfter = await prisma.attendance.count({
      where: {
        studentId: data.student.id,
      },
    });

    const auditAfter = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
      },
    });

    expect(attendanceAfter).toBe(attendanceBefore);
    expect(auditAfter).toBe(auditBefore);
  });
});
