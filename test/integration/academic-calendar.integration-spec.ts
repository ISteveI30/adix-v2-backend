import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';

import { AcademicCalendarService } from '../../src/modules/attendance/academic-calendar.service';
import { AttendanceRecoveriesService } from '../../src/modules/attendance/attendance-recoveries.service';

import { SaveCalendarEventDto } from '../../src/modules/attendance/dto/academic-calendar.dto';

import { createTestDatabase } from './test-database';

import {
  createRecoveryFixture,
  deleteRecoveryFixture,
  type RecoveryFixture,
} from './fixtures/attendance-recovery.fixture';

describe('Academic calendar integration', () => {
  let prisma: PrismaService;
  let audit: AuditService;

  let calendar: AcademicCalendarService;
  let recoveries: AttendanceRecoveriesService;

  let fixture: RecoveryFixture | undefined;

  const now = new Date('2026-12-14T19:05:00.000Z');

  beforeAll(async () => {
    prisma = await createTestDatabase();

    audit = new AuditService(prisma);

    calendar = new AcademicCalendarService(prisma, audit);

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

    if (!fixture) {
      return;
    }

    const [database] = await prisma.$queryRaw<{ name: string }[]>`
      SELECT current_database() AS name
    `;

    if (database?.name !== 'preadixdb_v2_test') {
      throw new Error('La limpieza solo está permitida en la base de pruebas.');
    }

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

  function getDto(overrides: Partial<SaveCalendarEventDto> = {}): SaveCalendarEventDto {
    const data = getFixture();

    return {
      academicPeriodId: data.period.id,
      cycleId: null,
      eventDate: '2026-12-25',
      eventType: 'HOLIDAY',
      title: 'Feriado académico',
      description: null,
      requiresAttendance: false,

      ...overrides,
    };
  }

  async function scheduleRecovery(recoveryDate = '2026-12-14') {
    const data = getFixture();

    return recoveries.schedule(
      {
        attendanceId: data.attendances[0].id,
        cycleId: data.cycle.id,
        cycleGroupId: data.afternoonGroup.id,
        shiftId: data.afternoonShift.id,
        recoveryDate,
      },
      data.userId,
    );
  }

  it('crea un feriado para todo el periodo académico', async () => {
    const data = getFixture();

    const result = await calendar.create(getDto(), data.userId);

    const saved = await prisma.academicCalendar.findUniqueOrThrow({
      where: {
        id: result.id,
      },
    });

    expect(saved.academicPeriodId).toBe(data.period.id);
    expect(saved.cycleId).toBeNull();
    expect(saved.eventType).toBe('HOLIDAY');
    expect(saved.requiresAttendance).toBe(false);
    expect(saved.isActive).toBe(true);

    expect(saved.eventDate).toEqual(new Date('2026-12-25T00:00:00.000Z'));
  });

  it('crea una clase extraordinaria para un ciclo específico', async () => {
    const data = getFixture();

    const result = await calendar.create(
      getDto({
        cycleId: data.cycle.id,
        eventDate: '2026-12-20',
        eventType: 'SPECIAL_CLASS',
        title: 'Clase extraordinaria',
        requiresAttendance: true,
      }),
      data.userId,
    );

    expect(result.cycleId).toBe(data.cycle.id);
    expect(result.requiresAttendance).toBe(true);
    expect(result.eventDate).toBe('2026-12-20');
  });

  it('rechaza un feriado que requiere asistencia', async () => {
    const data = getFixture();

    await expect(
      calendar.create(
        getDto({
          requiresAttendance: true,
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza fechas fuera del periodo académico', async () => {
    const data = getFixture();

    await expect(
      calendar.create(
        getDto({
          eventDate: '2027-01-01',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza fechas fuera de las fechas del ciclo', async () => {
    const data = getFixture();

    await prisma.cycle.update({
      where: {
        id: data.cycle.id,
      },

      data: {
        endDate: new Date('2026-12-20T00:00:00.000Z'),
      },
    });

    await expect(
      calendar.create(
        getDto({
          cycleId: data.cycle.id,
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza un periodo académico inexistente', async () => {
    const data = getFixture();

    await expect(
      calendar.create(
        getDto({
          academicPeriodId: 2147483647,
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('impide duplicar eventos activos del mismo ámbito', async () => {
    const data = getFixture();

    await calendar.create(getDto(), data.userId);

    await expect(
      calendar.create(
        getDto({
          title: 'Otro feriado',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const total = await prisma.academicCalendar.count({
      where: {
        academicPeriodId: data.period.id,
        isActive: true,
      },
    });

    expect(total).toBe(1);
  });

  it('permite un evento general y uno específico en la misma fecha', async () => {
    const data = getFixture();

    await calendar.create(getDto(), data.userId);

    await calendar.create(
      getDto({
        cycleId: data.cycle.id,
        eventType: 'SPECIAL_CLASS',
        title: 'Clase autorizada',
        requiresAttendance: true,
      }),
      data.userId,
    );

    const total = await prisma.academicCalendar.count({
      where: {
        academicPeriodId: data.period.id,
        isActive: true,
      },
    });

    expect(total).toBe(2);
  });

  it('consulta eventos generales y específicos al filtrar por ciclo', async () => {
    const data = getFixture();

    const general = await calendar.create(getDto(), data.userId);

    const specific = await calendar.create(
      getDto({
        cycleId: data.cycle.id,
        eventDate: '2026-12-20',
        eventType: 'SPECIAL_CLASS',
        title: 'Clase extraordinaria',
        requiresAttendance: true,
      }),
      data.userId,
    );

    const result = await calendar.findAll({
      academicPeriodId: data.period.id,
      cycleId: data.cycle.id,
      page: 1,
      limit: 20,
      status: 'ACTIVE',
    });

    expect(result.meta.total).toBe(2);

    expect(result.data.map((event) => event.id)).toEqual([specific.id, general.id]);
  });

  it('aplica filtros de fecha, búsqueda y paginación', async () => {
    const data = getFixture();

    const first = await calendar.create(
      getDto({
        eventDate: '2026-12-20',
        title: 'Suspensión por mantenimiento',
        eventType: 'SUSPENSION',
      }),
      data.userId,
    );

    await calendar.create(
      getDto({
        eventDate: '2026-12-21',
        title: 'Suspensión administrativa',
        eventType: 'SUSPENSION',
      }),
      data.userId,
    );

    await calendar.create(getDto(), data.userId);

    const result = await calendar.findAll({
      academicPeriodId: data.period.id,
      dateFrom: '2026-12-20',
      dateTo: '2026-12-21',
      search: 'Suspensión',
      page: 1,
      limit: 1,
    });

    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe(first.id);
    expect(result.meta.total).toBe(2);
    expect(result.meta.totalPages).toBe(2);
    expect(result.meta.hasNextPage).toBe(true);
  });

  it('actualiza un evento académico', async () => {
    const data = getFixture();

    const event = await calendar.create(getDto(), data.userId);

    const updated = await calendar.update(
      event.id,
      getDto({
        eventDate: '2026-12-24',
        eventType: 'SUSPENSION',
        title: 'Suspensión de clases',
        description: 'Cambio de programación.',
      }),
      data.userId,
    );

    expect(updated.id).toBe(event.id);
    expect(updated.eventDate).toBe('2026-12-24');
    expect(updated.eventType).toBe('SUSPENSION');

    expect(updated.description).toBe('Cambio de programación.');
  });

  it('archiva y restaura un evento sin eliminarlo', async () => {
    const data = getFixture();

    const event = await calendar.create(getDto(), data.userId);

    const archived = await calendar.updateStatus(
      event.id,
      {
        isActive: false,
      },
      data.userId,
    );

    expect(archived.isActive).toBe(false);

    const active = await calendar.findAll({
      academicPeriodId: data.period.id,
      status: 'ACTIVE',
      page: 1,
      limit: 20,
    });

    expect(active.meta.total).toBe(0);

    const archivedEvents = await calendar.findAll({
      academicPeriodId: data.period.id,
      status: 'ARCHIVED',
      page: 1,
      limit: 20,
    });

    expect(archivedEvents.meta.total).toBe(1);

    const restored = await calendar.updateStatus(
      event.id,
      {
        isActive: true,
      },
      data.userId,
    );

    expect(restored.id).toBe(event.id);
    expect(restored.isActive).toBe(true);
  });

  it('impide restaurar un evento si ya existe otro activo', async () => {
    const data = getFixture();

    const event = await calendar.create(getDto(), data.userId);

    await calendar.updateStatus(
      event.id,
      {
        isActive: false,
      },
      data.userId,
    );

    await calendar.create(
      getDto({
        title: 'Nuevo feriado',
      }),
      data.userId,
    );

    await expect(
      calendar.updateStatus(
        event.id,
        {
          isActive: true,
        },
        data.userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('impide crear eventos que afecten asistencias existentes', async () => {
    const data = getFixture();

    await expect(
      calendar.create(
        getDto({
          eventDate: '2026-12-10',
          eventType: 'SUSPENSION',
          title: 'Suspensión retroactiva',
        }),
        data.userId,
      ),
    ).rejects.toThrow('La fecha ya tiene asistencias registradas');

    const attendance = await prisma.attendance.findUniqueOrThrow({
      where: {
        id: data.attendances[0].id,
      },
    });

    expect(attendance.status).toBe('ABSENT');
  });

  it('impide trasladar un evento a una fecha con asistencias', async () => {
    const data = getFixture();

    const event = await calendar.create(getDto(), data.userId);

    await expect(
      calendar.update(
        event.id,
        getDto({
          eventDate: '2026-12-10',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const saved = await calendar.findOne(event.id);

    expect(saved.eventDate).toBe('2026-12-25');
  });

  it('protege las recuperaciones programadas', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    await expect(
      calendar.create(
        getDto({
          eventDate: '2026-12-14',
          eventType: 'SUSPENSION',
          title: 'Suspensión de clases',
        }),
        data.userId,
      ),
    ).rejects.toThrow('La fecha tiene recuperaciones programadas o completadas');

    const saved = await prisma.attendanceRecovery.findUniqueOrThrow({
      where: {
        id: recovery.id,
      },
    });

    expect(saved.status).toBe('PLANNED');
  });

  it('protege las recuperaciones completadas', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    await recoveries.confirm(recovery.id, data.userId);

    await expect(
      calendar.create(
        getDto({
          cycleId: data.cycle.id,
          eventDate: '2026-12-14',
        }),
        data.userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('permite modificar el calendario cuando la recuperación está cancelada', async () => {
    const data = getFixture();

    const recovery = await scheduleRecovery();

    await recoveries.cancel(
      recovery.id,
      {
        reason: 'Cambio solicitado.',
      },
      data.userId,
    );

    const event = await calendar.create(
      getDto({
        eventDate: '2026-12-14',
        eventType: 'SUSPENSION',
        title: 'Suspensión de clases',
      }),
      data.userId,
    );

    expect(event.isActive).toBe(true);
    expect(event.requiresAttendance).toBe(false);
  });

  it('impide programar recuperaciones durante una suspensión', async () => {
    const data = getFixture();

    await calendar.create(
      getDto({
        eventDate: '2026-12-14',
        eventType: 'SUSPENSION',
        title: 'Suspensión de clases',
      }),
      data.userId,
    );

    await expect(scheduleRecovery()).rejects.toBeInstanceOf(ConflictException);

    const total = await prisma.attendanceRecovery.count({
      where: {
        attendance: {
          studentId: data.student.id,
        },
      },
    });

    expect(total).toBe(0);
  });

  it('permite recuperar en domingo mediante una clase extraordinaria', async () => {
    const data = getFixture();

    await calendar.create(
      getDto({
        cycleId: data.cycle.id,
        eventDate: '2026-12-20',
        eventType: 'SPECIAL_CLASS',
        title: 'Clase extraordinaria',
        requiresAttendance: true,
      }),
      data.userId,
    );

    const result = await scheduleRecovery('2026-12-20');

    expect(result.status).toBe('PLANNED');
    expect(result.recoveryDate).toBe('2026-12-20');
  });

  it('prioriza una clase específica sobre una suspensión general', async () => {
    const data = getFixture();

    await calendar.create(
      getDto({
        eventDate: '2026-12-20',
        eventType: 'SUSPENSION',
        title: 'Suspensión general',
      }),
      data.userId,
    );

    await calendar.create(
      getDto({
        cycleId: data.cycle.id,
        eventDate: '2026-12-20',
        eventType: 'SPECIAL_CLASS',
        title: 'Clase autorizada del ciclo',
        requiresAttendance: true,
      }),
      data.userId,
    );

    const recovery = await scheduleRecovery('2026-12-20');

    expect(recovery.status).toBe('PLANNED');
  });

  it('conserva la auditoría de creación, actualización y cambios de estado', async () => {
    const data = getFixture();

    const event = await calendar.create(getDto(), data.userId);

    await calendar.update(
      event.id,
      getDto({
        title: 'Feriado actualizado',
      }),
      data.userId,
    );

    await calendar.updateStatus(
      event.id,
      {
        isActive: false,
      },
      data.userId,
    );

    await calendar.updateStatus(
      event.id,
      {
        isActive: true,
      },
      data.userId,
    );

    const logs = await prisma.auditLog.findMany({
      where: {
        entity: 'AcademicCalendar',
        entityId: event.id,
        performedBy: data.userId,
      },

      orderBy: {
        id: 'asc',
      },
    });

    expect(logs.map((log) => log.action)).toEqual(['CREATE', 'UPDATE', 'ARCHIVE', 'RESTORE']);

    expect(logs[1].previousData).toMatchObject({
      title: 'Feriado académico',
    });

    expect(logs[1].newData).toMatchObject({
      title: 'Feriado actualizado',
    });
  });

  it('revierte la creación del evento si falla la auditoría', async () => {
    const data = getFixture();

    const spy = jest
      .spyOn(audit, 'log')
      .mockRejectedValueOnce(new Error('Fallo de auditoría simulado.'));

    try {
      await expect(calendar.create(getDto(), data.userId)).rejects.toThrow(
        'Fallo de auditoría simulado.',
      );
    } finally {
      spy.mockRestore();
    }

    const total = await prisma.academicCalendar.count({
      where: {
        academicPeriodId: data.period.id,
      },
    });

    expect(total).toBe(0);
  });

  it('impide crear eventos duplicados concurrentemente', async () => {
    const data = getFixture();

    const results = await Promise.allSettled([
      calendar.create(getDto(), data.userId),

      calendar.create(
        getDto({
          title: 'Feriado concurrente',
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

    const total = await prisma.academicCalendar.count({
      where: {
        academicPeriodId: data.period.id,
        isActive: true,
      },
    });

    expect(total).toBe(1);
  });

  it('protege la concurrencia entre una suspensión y una recuperación', async () => {
    const data = getFixture();

    const results = await Promise.allSettled([
      calendar.create(
        getDto({
          eventDate: '2026-12-14',
          eventType: 'SUSPENSION',
          title: 'Suspensión concurrente',
        }),
        data.userId,
      ),

      scheduleRecovery(),
    ]);

    const successful = results.filter((result) => result.status === 'fulfilled');

    const rejected = results.filter((result) => result.status === 'rejected');

    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    if (rejected[0].status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(ConflictException);
    }

    const events = await prisma.academicCalendar.count({
      where: {
        academicPeriodId: data.period.id,
        isActive: true,
      },
    });

    const planned = await prisma.attendanceRecovery.count({
      where: {
        attendance: {
          studentId: data.student.id,
        },
        status: 'PLANNED',
      },
    });

    expect(events + planned).toBe(1);
  });
});
