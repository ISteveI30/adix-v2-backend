import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';

import { AttendanceRegularizationService } from '../../src/modules/attendance/attendance-regularization.service';
import { AttendanceReconciliationService } from '../../src/modules/attendance/attendance-reconciliation.service';

import { SaveAttendanceRegularizationDto } from '../../src/modules/attendance/dto/attendance-regularization.dto';

import { parseAttendanceTime } from '../../src/modules/attendance/attendance-time.util';

import { createTestDatabase } from './test-database';

import {
  createRecoveryFixture,
  deleteRecoveryFixture,
  type RecoveryFixture,
} from './fixtures/attendance-recovery.fixture';

describe('Attendance regularization integration', () => {
  let prisma: PrismaService;
  let audit: AuditService;

  let service: AttendanceRegularizationService;
  let reconciliation: AttendanceReconciliationService;

  let fixture: RecoveryFixture | undefined;
  let fixtures: RecoveryFixture[] = [];

  const settingKey = 'attendance_control_start_date';

  const now = new Date('2026-12-14T19:05:00.000Z');

  const historicalDate = new Date('2026-12-01T12:00:00.000Z');

  const regularizationDate = '2026-12-12';

  beforeAll(async () => {
    prisma = await createTestDatabase();

    audit = new AuditService(prisma);

    service = new AttendanceRegularizationService(prisma, audit);

    reconciliation = new AttendanceReconciliationService(prisma);

    const existingSetting = await prisma.setting.findUnique({
      where: {
        key: settingKey,
      },
    });

    if (existingSetting) {
      throw new Error('La configuración de asistencia ya existe en la base de pruebas.');
    }
  });

  beforeEach(async () => {
    fixture = undefined;
    fixtures = [];

    fixture = await createHistoricalFixture();

    await prisma.setting.create({
      data: {
        key: settingKey,
        value: '2026-12-01',
        category: 'ATTENDANCE',
        updatedBy: fixture.userId,
      },
    });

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

    const [database] = await prisma.$queryRaw<{ name: string }[]>`
      SELECT current_database() AS name
    `;

    if (database?.name !== 'preadixdb_v2_test') {
      throw new Error('La limpieza solo está permitida en la base de pruebas.');
    }

    if (fixture) {
      await prisma.setting.deleteMany({
        where: {
          key: settingKey,
          updatedBy: fixture.userId,
        },
      });
    }

    for (const data of fixtures) {
      await prisma.academicCalendar.deleteMany({
        where: {
          academicPeriodId: data.period.id,
        },
      });

      await prisma.cycleGroupSchedule.deleteMany({
        where: {
          cycleGroupId: {
            in: [data.morningGroup.id, data.afternoonGroup.id],
          },
        },
      });

      await deleteRecoveryFixture(prisma, data);
    }
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  async function createHistoricalFixture() {
    const data = await createRecoveryFixture(prisma);

    fixtures.push(data);

    const timestamps = {
      createdAt: historicalDate,
      updatedAt: historicalDate,
    };

    await prisma.$transaction(async (tx) => {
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

    return data;
  }

  function getFixture(): RecoveryFixture {
    if (!fixture) {
      throw new Error('Fixture no disponible.');
    }

    return fixture;
  }

  function getDto(
    overrides: Partial<SaveAttendanceRegularizationDto> = {},
  ): SaveAttendanceRegularizationDto {
    const data = getFixture();

    return {
      date: regularizationDate,
      reason: 'Regularización del registro físico.',

      items: [
        {
          enrollmentId: data.enrollment.id,
          status: 'ABSENT',
        },
      ],

      ...overrides,
    };
  }

  async function findAttendance(studentId: number, date = regularizationDate) {
    return prisma.attendance.findUnique({
      where: {
        studentId_attendanceDate: {
          studentId,

          attendanceDate: new Date(`${date}T00:00:00.000Z`),
        },
      },
    });
  }

  it('regulariza una asistencia presente y convierte la hora de Lima', async () => {
    const data = getFixture();

    const result = await service.save(
      getDto({
        items: [
          {
            enrollmentId: data.enrollment.id,
            status: 'PRESENT',
            entryTime: '07:55',
            observations: 'Asistencia verificada.',
          },
        ],
      }),
      data.userId,
    );

    expect(result.created).toBe(1);

    const saved = await findAttendance(data.student.id);

    expect(saved).not.toBeNull();
    expect(saved?.status).toBe('PRESENT');

    expect(saved?.entryAt).toEqual(new Date('2026-12-12T12:55:00.000Z'));

    expect(saved?.registrationMethod).toBe('MANUAL');
    expect(saved?.registeredBy).toBe(data.userId);

    expect(saved?.observations).toBe('Asistencia verificada.');
  });

  it('regulariza una tardanza histórica', async () => {
    const data = getFixture();

    await service.save(
      getDto({
        items: [
          {
            enrollmentId: data.enrollment.id,
            status: 'LATE',
            entryTime: '08:30',
          },
        ],
      }),
      data.userId,
    );

    const saved = await findAttendance(data.student.id);

    expect(saved?.status).toBe('LATE');

    expect(saved?.entryAt).toEqual(new Date('2026-12-12T13:30:00.000Z'));
  });

  it('regulariza una falta sin hora de ingreso', async () => {
    const data = getFixture();

    await service.save(getDto(), data.userId);

    const saved = await findAttendance(data.student.id);

    expect(saved).not.toBeNull();
    expect(saved?.status).toBe('ABSENT');
    expect(saved?.entryAt).toBeNull();
    expect(saved?.isJustified).toBe(false);
    expect(saved?.isRecovery).toBe(false);
  });

  it('conserva el horario histórico y la tolerancia', async () => {
    const data = getFixture();

    await service.save(getDto(), data.userId);

    const saved = await findAttendance(data.student.id);

    expect(saved?.enrollmentId).toBe(data.enrollment.id);

    expect(saved?.actualShiftId).toBe(data.morningShift.id);

    expect(saved?.scheduledEarlyEntryTime).toEqual(parseAttendanceTime('06:30'));

    expect(saved?.scheduledEntryTime).toEqual(parseAttendanceTime('08:00'));

    expect(saved?.scheduledExitTime).toEqual(parseAttendanceTime('13:00'));

    expect(saved?.appliedToleranceMinutes).toBe(10);
  });

  it('prioriza el horario particular del grupo para el día evaluado', async () => {
    const data = getFixture();

    await prisma.cycleGroupSchedule.create({
      data: {
        cycleGroupId: data.morningGroup.id,
        dayOfWeek: 6,

        earlyEntryTime: parseAttendanceTime('07:30'),

        entryTime: parseAttendanceTime('09:00'),

        exitTime: parseAttendanceTime('12:00'),

        toleranceMinutes: 15,

        createdAt: historicalDate,
        updatedAt: historicalDate,
      },
    });

    await service.save(getDto(), data.userId);

    const saved = await findAttendance(data.student.id);

    expect(saved?.scheduledEntryTime).toEqual(parseAttendanceTime('09:00'));

    expect(saved?.scheduledExitTime).toEqual(parseAttendanceTime('12:00'));

    expect(saved?.appliedToleranceMinutes).toBe(15);
  });

  it('regulariza asistencias virtuales sin exigir horario presencial', async () => {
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

    await service.save(
      getDto({
        items: [
          {
            enrollmentId: data.enrollment.id,
            status: 'PRESENT',
            entryTime: '08:00',
          },
        ],
      }),
      data.userId,
    );

    const saved = await findAttendance(data.student.id);

    expect(saved?.status).toBe('PRESENT');
    expect(saved?.actualShiftId).toBeNull();
    expect(saved?.scheduledEntryTime).toBeNull();
    expect(saved?.scheduledExitTime).toBeNull();
    expect(saved?.appliedToleranceMinutes).toBeNull();
  });

  it('regulariza varios estudiantes con estados diferentes', async () => {
    const data = getFixture();

    const second = await createHistoricalFixture();
    const third = await createHistoricalFixture();

    const result = await service.save(
      getDto({
        items: [
          {
            enrollmentId: data.enrollment.id,
            status: 'PRESENT',
            entryTime: '07:55',
          },
          {
            enrollmentId: second.enrollment.id,
            status: 'LATE',
            entryTime: '08:25',
          },
          {
            enrollmentId: third.enrollment.id,
            status: 'ABSENT',
          },
        ],
      }),
      data.userId,
    );

    expect(result.created).toBe(3);

    const firstAttendance = await findAttendance(data.student.id);

    const secondAttendance = await findAttendance(second.student.id);

    const thirdAttendance = await findAttendance(third.student.id);

    expect(firstAttendance?.status).toBe('PRESENT');
    expect(secondAttendance?.status).toBe('LATE');
    expect(thirdAttendance?.status).toBe('ABSENT');

    const logs = await prisma.auditLog.findMany({
      where: {
        performedBy: data.userId,
        entity: 'Attendance',
        action: 'BULK_UPDATE',
      },
    });

    expect(logs).toHaveLength(1);
    expect(logs[0].entityId).toBeNull();

    expect(logs[0].newData).toMatchObject({
      regularization: true,
      total: 3,
    });
  });

  it('impide sobrescribir una asistencia existente', async () => {
    const data = getFixture();

    await expect(
      service.save(
        getDto({
          date: '2026-12-10',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const saved = await findAttendance(data.student.id, '2026-12-10');

    expect(saved?.status).toBe('ABSENT');
    expect(saved?.registrationMethod).toBe('SYSTEM');
    expect(saved?.entryAt).toBeNull();
  });

  it('rechaza matrículas duplicadas en una solicitud', async () => {
    const data = getFixture();

    await expect(
      service.save(
        getDto({
          items: [
            {
              enrollmentId: data.enrollment.id,
              status: 'ABSENT',
            },
            {
              enrollmentId: data.enrollment.id,
              status: 'ABSENT',
            },
          ],
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(await findAttendance(data.student.id)).toBeNull();
  });

  it('rechaza matrículas inexistentes', async () => {
    const data = getFixture();

    await expect(
      service.save(
        getDto({
          items: [
            {
              enrollmentId: 2147483647,
              status: 'ABSENT',
            },
          ],
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza regularizaciones sin un motivo válido', async () => {
    const data = getFixture();

    await expect(
      service.save(
        getDto({
          reason: ' ',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza una fecha anterior al inicio del control', async () => {
    const data = getFixture();

    await prisma.setting.update({
      where: {
        key: settingKey,
      },

      data: {
        value: '2026-12-13',
      },
    });

    await expect(service.save(getDto(), data.userId)).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza regularizar el día actual', async () => {
    const data = getFixture();

    await expect(
      service.save(
        getDto({
          date: '2026-12-14',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza regularizaciones futuras', async () => {
    const data = getFixture();

    await expect(
      service.save(
        getDto({
          date: '2026-12-15',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza domingos que no requieren asistencia', async () => {
    const data = getFixture();

    await expect(
      service.save(
        getDto({
          date: '2026-12-13',
        }),
        data.userId,
      ),
    ).rejects.toThrow(/la fecha no requiere asistencia/i);
  });

  it('rechaza regularizar faltas durante un feriado', async () => {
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

    await expect(service.save(getDto(), data.userId)).rejects.toBeInstanceOf(ConflictException);

    expect(await findAttendance(data.student.id)).toBeNull();
  });

  it('permite regularizar una clase extraordinaria en domingo', async () => {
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

    const result = await service.save(
      getDto({
        date: '2026-12-13',
      }),
      data.userId,
    );

    expect(result.created).toBe(1);

    const saved = await findAttendance(data.student.id, '2026-12-13');

    expect(saved?.status).toBe('ABSENT');
  });

  it('rechaza matrículas con modificaciones posteriores', async () => {
    const data = getFixture();

    await prisma.enrollment.update({
      where: {
        id: data.enrollment.id,
      },

      data: {
        updatedAt: now,
      },
    });

    await expect(service.save(getDto(), data.userId)).rejects.toThrow(
      'Requiere revisión histórica',
    );

    expect(await findAttendance(data.student.id)).toBeNull();
  });

  it('rechaza horarios modificados posteriormente', async () => {
    const data = getFixture();

    await prisma.shift.update({
      where: {
        id: data.morningShift.id,
      },

      data: {
        toleranceMinutes: 20,
        updatedAt: now,
      },
    });

    await expect(service.save(getDto(), data.userId)).rejects.toThrow(
      'Requiere revisión histórica',
    );
  });

  it('rechaza regularizaciones con recuperaciones superpuestas', async () => {
    const data = getFixture();

    await prisma.attendanceRecovery.create({
      data: {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.morningGroup.id,
        shiftId: data.morningShift.id,

        recoveryDate: new Date('2026-12-12T00:00:00.000Z'),

        status: 'PLANNED',

        scheduledEarlyEntryTime: parseAttendanceTime('06:30'),

        scheduledEntryTime: parseAttendanceTime('08:00'),

        scheduledExitTime: parseAttendanceTime('13:00'),

        appliedToleranceMinutes: 10,
        registeredBy: data.userId,
      },
    });

    await expect(service.save(getDto(), data.userId)).rejects.toThrow(
      /el horario se superpone con una recuperación/i,
    );

    expect(await findAttendance(data.student.id)).toBeNull();
  });

  it('permite regularizar cuando la recuperación corresponde a otro horario', async () => {
    const data = getFixture();

    await prisma.attendanceRecovery.create({
      data: {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.afternoonGroup.id,
        shiftId: data.afternoonShift.id,

        recoveryDate: new Date('2026-12-12T00:00:00.000Z'),

        status: 'PLANNED',

        scheduledEarlyEntryTime: parseAttendanceTime('13:30'),

        scheduledEntryTime: parseAttendanceTime('14:00'),

        scheduledExitTime: parseAttendanceTime('18:00'),

        appliedToleranceMinutes: 10,
        registeredBy: data.userId,
      },
    });

    const result = await service.save(getDto(), data.userId);

    expect(result.created).toBe(1);
  });

  it('rechaza todo el lote si una asistencia no es válida', async () => {
    const data = getFixture();
    const second = await createHistoricalFixture();

    await expect(
      service.save(
        getDto({
          items: [
            {
              enrollmentId: data.enrollment.id,
              status: 'ABSENT',
            },
            {
              enrollmentId: second.enrollment.id,
              status: 'PRESENT',
            },
          ],
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(await findAttendance(data.student.id)).toBeNull();

    expect(await findAttendance(second.student.id)).toBeNull();

    const logs = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
      },
    });

    expect(logs).toBe(0);
  });

  it('registra la regularización individual en auditoría', async () => {
    const data = getFixture();

    const reason = 'Asistencia verificada mediante registro físico.';

    const result = await service.save(getDto({ reason }), data.userId);

    const logs = await prisma.auditLog.findMany({
      where: {
        entity: 'Attendance',
        entityId: result.data[0].id,
        action: 'CREATE',
        performedBy: data.userId,
      },
    });

    expect(logs).toHaveLength(1);

    expect(logs[0].newData).toMatchObject({
      regularization: true,
      reason,
      attendanceDate: regularizationDate,
      total: 1,

      records: [
        {
          enrollmentId: data.enrollment.id,
          status: 'ABSENT',
          registrationMethod: 'MANUAL',
        },
      ],
    });

    expect(logs[0].description).toContain(reason);
  });

  it('revierte todas las asistencias si falla la auditoría', async () => {
    const data = getFixture();
    const second = await createHistoricalFixture();

    const spy = jest
      .spyOn(audit, 'log')
      .mockRejectedValueOnce(new Error('Fallo de auditoría simulado.'));

    try {
      await expect(
        service.save(
          getDto({
            items: [
              {
                enrollmentId: data.enrollment.id,
                status: 'ABSENT',
              },
              {
                enrollmentId: second.enrollment.id,
                status: 'ABSENT',
              },
            ],
          }),
          data.userId,
        ),
      ).rejects.toThrow('Fallo de auditoría simulado.');
    } finally {
      spy.mockRestore();
    }

    expect(await findAttendance(data.student.id)).toBeNull();

    expect(await findAttendance(second.student.id)).toBeNull();

    const logs = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
      },
    });

    expect(logs).toBe(0);
  });

  it('impide regularizaciones concurrentes del mismo estudiante y fecha', async () => {
    const data = getFixture();

    const results = await Promise.allSettled([
      service.save(getDto(), data.userId),

      service.save(
        getDto({
          items: [
            {
              enrollmentId: data.enrollment.id,
              status: 'PRESENT',
              entryTime: '08:00',
            },
          ],
        }),
        data.userId,
      ),
    ]);

    const successful = results.filter((result) => result.status === 'fulfilled');

    const rejected = results.filter((result) => result.status === 'rejected');

    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    if (rejected[0].status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    }

    const total = await prisma.attendance.count({
      where: {
        studentId: data.student.id,

        attendanceDate: new Date('2026-12-12T00:00:00.000Z'),
      },
    });

    expect(total).toBe(1);

    const logs = await prisma.auditLog.count({
      where: {
        performedBy: data.userId,
        entity: 'Attendance',
        action: 'CREATE',
      },
    });

    expect(logs).toBe(1);
  });

  it('retira de conciliación una asistencia después de regularizarla', async () => {
    const data = getFixture();

    const query = {
      academicPeriodId: data.period.id,
      dateFrom: regularizationDate,
      dateTo: regularizationDate,
      page: 1,
      limit: 20,
    };

    const before = await reconciliation.findPending(query);

    expect(before.summary.total).toBe(1);
    expect(before.summary.pending).toBe(1);

    await service.save(getDto(), data.userId);

    const after = await reconciliation.findPending(query);

    expect(after.summary.total).toBe(0);
    expect(after.summary.pending).toBe(0);
    expect(after.data).toHaveLength(0);
  });

  it('rechaza regularizaciones sin configuración de inicio', async () => {
    const data = getFixture();

    await prisma.setting.deleteMany({
      where: {
        key: settingKey,
        updatedBy: data.userId,
      },
    });

    await expect(service.save(getDto(), data.userId)).rejects.toBeInstanceOf(ConflictException);
  });
});
