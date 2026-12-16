import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { formatDateOnly, todayDateOnly } from '../../src/common/utils/date.util';
import { AttendanceReportsService } from '../../src/modules/reports/attendance-reports.service';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Reportes de asistencia: integración', () => {
  let prisma: PrismaService;
  let service: AttendanceReportsService;
  let fixture: ExamFixture | undefined;
  let shiftId: number | undefined;

  function day(offset = 0) {
    return new Date(todayDateOnly().getTime() + offset * 86400000);
  }
  function data() {
    if (!fixture) throw new Error('Fixture no disponible.');
    return fixture;
  }
  function filters() {
    return {
      academicPeriodId: data().period.id,
      dateFrom: formatDateOnly(day(-10)),
      dateTo: formatDateOnly(day()),
      minAbsences: 3,
    };
  }
  async function mark(
    index: number,
    offset: number,
    status: 'PRESENT' | 'LATE' | 'ABSENT',
    justified = false,
  ) {
    const f = data();
    return prisma.attendance.create({
      data: {
        studentId: f.students[index].id,
        enrollmentId: f.enrollments[index].id,
        attendanceDate: day(offset),
        status,
        registrationMethod: 'MANUAL',
        entryAt: status === 'ABSENT' ? null : new Date(day(offset).getTime() + 13 * 3600000),
        registeredBy: f.userId,
        ...(justified
          ? {
              isJustified: true,
              justification: 'Prueba',
              justifiedAt: new Date(),
              justifiedBy: f.userId,
            }
          : {}),
      },
    });
  }

  beforeAll(async () => {
    prisma = await createTestDatabase();
    const [db] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (db.name !== 'preadixdb_v2_test') throw new Error('Base de pruebas incorrecta.');
    service = new AttendanceReportsService(prisma);
  });
  beforeEach(async () => {
    fixture = undefined;
    shiftId = undefined;
    fixture = await createExamFixture(prisma);
    const f = data();
    const startDate = day(-30);
    const endDate = day(30);
    await prisma.$transaction(async (tx) => {
      await tx.academicPeriod.update({
        where: { id: f.period.id },
        data: { startDate, endDate, year: day().getUTCFullYear() },
      });
      await tx.cycle.update({ where: { id: f.cycle.id }, data: { startDate, endDate } });
      await tx.enrollment.updateMany({
        where: { cycleId: f.cycle.id },
        data: { enrollmentDate: startDate, startDate, endDate },
      });
    });
  });
  afterEach(async () => {
    if (!fixture) return;
    const f = fixture;
    await prisma.attendanceRecovery.deleteMany({ where: { cycleId: f.cycle.id } });
    await prisma.attendance.deleteMany({ where: { enrollment: { cycleId: f.cycle.id } } });
    await deleteExamFixture(prisma, f);
    if (shiftId !== undefined) await prisma.shift.delete({ where: { id: shiftId } });
  });
  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it('calcula tasas sobre registros y no convierte datos faltantes en ausencias', async () => {
    await mark(0, -3, 'PRESENT');
    await mark(0, -2, 'LATE');
    await mark(1, -3, 'ABSENT');
    await mark(1, -11, 'ABSENT');
    const result = await service.getOverview(filters());
    expect(result.totals).toMatchObject({
      records: 3,
      present: 1,
      late: 1,
      absent: 1,
      attendanceRate: 66.67,
      studentsWithRecords: 2,
      activeStudents: 3,
      activeWithoutRecords: 1,
    });
    expect(result.daily).toHaveLength(2);
    expect(result.groups).toHaveLength(1);
  });

  it('distingue faltas recuperadas, justificadas e injustificadas', async () => {
    const f = data();
    const absence = await mark(0, -5, 'ABSENT', true);
    await mark(0, -4, 'ABSENT', true);
    await mark(0, -3, 'ABSENT');
    const shift = await prisma.shift.create({ data: { code: f.tag, name: f.tag } });
    shiftId = shift.id;
    const entryAt = new Date(day(-2).getTime() + 13 * 3600000);
    await prisma.attendanceRecovery.create({
      data: {
        attendanceId: absence.id,
        cycleId: f.cycle.id,
        cycleGroupId: f.group.id,
        shiftId: shift.id,
        recoveryDate: day(-2),
        status: 'COMPLETED',
        attendanceStatus: 'PRESENT',
        entryAt,
        registeredBy: f.userId,
        confirmedBy: f.userId,
        confirmedAt: entryAt,
        scheduledEarlyEntryTime: new Date('1970-01-01T07:00:00Z'),
        scheduledEntryTime: new Date('1970-01-01T08:00:00Z'),
        scheduledExitTime: new Date('1970-01-01T12:00:00Z'),
        appliedToleranceMinutes: 10,
      },
    });
    const result = await service.getOverview({ ...filters(), minAbsences: 1 });
    expect(result.totals).toMatchObject({
      absent: 3,
      recovered: 1,
      justifiedAbsent: 1,
      unresolvedAbsent: 1,
      atRisk: 1,
      attendanceRate: 0,
    });
  });

  it('prioriza estudiantes activos con faltas recurrentes y pagina sin duplicarlos', async () => {
    const f = data();
    for (const offset of [-5, -4, -3, -2]) await mark(0, offset, 'ABSENT');
    for (const offset of [-5, -4, -3]) {
      await mark(1, offset, 'ABSENT');
      await mark(2, offset, 'ABSENT');
    }
    await prisma.enrollment.update({
      where: { id: f.enrollments[2].id },
      data: { status: 'WITHDRAWN', closedDate: day() },
    });
    const result = await service.getOverview(filters());
    expect(result.totals.atRisk).toBe(2);
    const first = await service.getRisk({ ...filters(), page: 1, limit: 1 });
    const second = await service.getRisk({ ...filters(), page: 2, limit: 1 });
    expect(first.meta).toMatchObject({ total: 2, totalPages: 2, hasNextPage: true });
    expect(first.data[0]).toMatchObject({ studentId: f.students[0].id, unresolvedAbsent: 4 });
    expect(second.data[0]).toMatchObject({ studentId: f.students[1].id, unresolvedAbsent: 3 });
  });

  it('devuelve tasas indeterminadas sin registros y valida periodo y fechas', async () => {
    const result = await service.getOverview(filters());
    expect(result.totals).toMatchObject({
      records: 0,
      attendanceRate: null,
      activeWithoutRecords: 3,
      atRisk: 0,
    });
    expect(result.daily).toEqual([]);
    expect((await service.getRisk({ ...filters(), page: 1, limit: 20 })).data).toEqual([]);
    await expect(
      service.getOverview({ ...filters(), academicPeriodId: -1 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getOverview({ ...filters(), dateTo: formatDateOnly(day(1)) }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
