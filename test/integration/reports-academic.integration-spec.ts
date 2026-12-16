import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { todayDateOnly } from '../../src/common/utils/date.util';
import { AcademicReportsService } from '../../src/modules/reports/academic-reports.service';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Reportes académicos: integración', () => {
  let prisma: PrismaService;
  let reports: AcademicReportsService;
  let fixture: ExamFixture | undefined;
  let classroomId: number | undefined;

  beforeAll(async () => {
    prisma = await createTestDatabase();
    const [database] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    if (database.name !== 'preadixdb_v2_test') throw new Error('Base de pruebas incorrecta.');
    reports = new AcademicReportsService(prisma);
  });

  beforeEach(async () => {
    fixture = undefined;
    classroomId = undefined;
    fixture = await createExamFixture(prisma);
    const f = fixture;
    const startDate = todayDateOnly();
    const endDate = new Date(startDate.getTime() + 30 * 86400000);
    await prisma.$transaction(async (tx) => {
      await tx.academicPeriod.update({
        where: { id: f.period.id },
        data: { startDate, endDate, year: startDate.getUTCFullYear() },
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
    await prisma.interested.deleteMany({ where: { academicPeriodId: fixture.period.id } });
    await deleteExamFixture(prisma, fixture);
    if (classroomId) await prisma.classroom.delete({ where: { id: classroomId } });
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  function data() {
    if (!fixture) throw new Error('Fixture no disponible.');
    return fixture;
  }

  it('cuenta alumnos únicos y no duplica un traslado', async () => {
    const f = data();
    const old = await prisma.enrollment.update({
      where: { id: f.enrollments[0].id },
      data: { status: 'TRANSFERRED', closedDate: todayDateOnly() },
    });
    await prisma.enrollment.create({
      data: {
        studentId: old.studentId,
        cycleId: old.cycleId,
        cycleGroupId: f.otherGroup.id,
        areaId: old.areaId,
        careerId: old.careerId,
        enrollmentDate: old.enrollmentDate,
        startDate: old.startDate,
        endDate: old.endDate,
        tuitionAmount: 0,
        cardAmount: 0,
      },
    });
    const result = await reports.getOverview({ academicPeriodId: f.period.id });
    expect(result.students).toMatchObject({
      total: 3,
      active: 3,
      newStudents: 3,
      returningStudents: 0,
    });
    expect(result.enrollments).toMatchObject({ total: 4, transferred: 1 });
    expect(result.monthly.reduce((sum, row) => sum + row.students, 0)).toBe(3);
    expect(result.careers).toEqual([
      { careerId: f.career.id, career: f.career.name, area: f.area.name, students: 3 },
    ]);
  });

  it('excluye anulaciones y distingue retiro de finalización', async () => {
    const f = data();
    await prisma.enrollment.update({
      where: { id: f.enrollments[0].id },
      data: { status: 'CANCELLED', closedDate: todayDateOnly() },
    });
    await prisma.enrollment.update({
      where: { id: f.enrollments[1].id },
      data: { status: 'WITHDRAWN', closedDate: todayDateOnly() },
    });
    await prisma.enrollment.update({
      where: { id: f.enrollments[2].id },
      data: { status: 'FINISHED', closedDate: todayDateOnly() },
    });
    const result = await reports.getOverview({ academicPeriodId: f.period.id });
    expect(result.students).toMatchObject({ total: 2, active: 0, withdrawn: 1, finished: 1 });
    expect(result.enrollments).toMatchObject({ total: 3, cancelled: 1 });
  });

  it('mide conversiones de la cartera asignada y conserva el denominador', async () => {
    const f = data();
    expect(
      (await reports.getOverview({ academicPeriodId: f.period.id })).interested.conversionRate,
    ).toBeNull();
    await prisma.interested.createMany({
      data: [
        { academicPeriodId: f.period.id, firstNames: 'Activo', status: 'ACTIVE' },
        {
          academicPeriodId: f.period.id,
          firstNames: 'Convertido',
          status: 'CONVERTED',
          studentId: f.students[0].id,
          convertedAt: new Date(),
        },
        {
          academicPeriodId: f.period.id,
          firstNames: 'Archivado',
          status: 'ARCHIVED',
          archivedAt: new Date(),
        },
      ],
    });
    const result = await reports.getOverview({ academicPeriodId: f.period.id });
    expect(result.interested).toEqual({
      total: 3,
      active: 1,
      converted: 1,
      archived: 1,
      conversionRate: 33.33,
    });
  });

  it('calcula ocupación solo cuando existe capacidad y rechaza periodos inexistentes', async () => {
    const f = data();
    const classroom = await prisma.classroom.create({
      data: { code: f.tag, name: f.tag, capacity: 4 },
    });
    classroomId = classroom.id;
    await prisma.cycleGroup.update({ where: { id: f.group.id }, data: { classroomId } });
    const result = await reports.getOverview({ academicPeriodId: f.period.id });
    expect(result.groups.find((row) => row.groupId === f.group.id)).toMatchObject({
      activeStudents: 2,
      classroomCapacity: 4,
      occupancyPercent: 50,
    });
    expect(result.groups.find((row) => row.groupId === f.otherGroup.id)).toMatchObject({
      activeStudents: 1,
      classroomCapacity: null,
      occupancyPercent: null,
    });
    await expect(reports.getOverview({ academicPeriodId: -1 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
