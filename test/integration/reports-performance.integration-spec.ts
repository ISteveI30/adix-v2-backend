import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { PerformanceReportsService } from '../../src/modules/reports/performance-reports.service';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Reportes de rendimiento: integración', () => {
  let prisma: PrismaService;
  let service: PerformanceReportsService;
  let fixture: ExamFixture | undefined;

  function data() {
    if (!fixture) throw new Error('Fixture no disponible.');
    return fixture;
  }
  function filters() {
    return {
      academicPeriodId: data().period.id,
      resultScope: 'FINAL' as const,
      threshold: 50,
      minGrades: 2,
    };
  }
  async function exam(
    questions: number,
    status: 'CLOSED' | 'COMPLETED' | 'CANCELLED' = 'CLOSED',
    offset = 0,
  ) {
    const f = data();
    return prisma.exam.create({
      data: {
        academicPeriodId: f.period.id,
        title: f.tag,
        examType: 'MOCK',
        status,
        examDate: new Date(f.examDate.getTime() + offset * 86400000),
        totalQuestions: questions,
        pointsPerCorrect: 4,
        pointsPerIncorrect: 1,
        pointsPerBlank: 0,
        createdBy: f.userId,
      },
    });
  }
  async function grade(
    examId: number,
    questions: number,
    index: number,
    correct: number | null,
    status: 'ATTENDED' | 'ABSENT' | 'REGISTERED' | 'CANCELLED' = 'ATTENDED',
  ) {
    const f = data();
    const enrollment = f.enrollments[index];
    return prisma.examParticipant.create({
      data: {
        examId,
        studentId: f.students[index].id,
        enrollmentId: enrollment?.id,
        participantType: enrollment ? 'INTERNAL' : 'EXTERNAL',
        status,
        cycleId: enrollment?.cycleId,
        cycleGroupId: enrollment?.cycleGroupId,
        areaId: f.area.id,
        careerId: f.career.id,
        registeredBy: f.userId,
        ...(correct === null
          ? {}
          : {
              correctAnswers: correct,
              incorrectAnswers: 0,
              blankAnswers: questions - correct,
              score: correct * 4,
              gradedAt: new Date(),
              gradedBy: f.userId,
            }),
      },
    });
  }

  beforeAll(async () => {
    prisma = await createTestDatabase();
    const [db] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (db.name !== 'preadixdb_v2_test') throw new Error('Base de pruebas incorrecta.');
    service = new PerformanceReportsService(prisma);
  });
  beforeEach(async () => {
    fixture = undefined;
    fixture = await createExamFixture(prisma);
  });
  afterEach(async () => {
    if (fixture) await deleteExamFixture(prisma, fixture);
  });
  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it('normaliza puntajes de distintos máximos y excluye ausencias del promedio', async () => {
    const a = await exam(10);
    const b = await exam(20, 'CLOSED', 1);
    await grade(a.id, 10, 0, 5);
    await grade(b.id, 20, 0, 10);
    await grade(a.id, 10, 1, null, 'ABSENT');
    const result = await service.getOverview(filters());
    expect(result.totals).toMatchObject({
      exams: 2,
      registered: 3,
      graded: 2,
      absent: 1,
      students: 2,
      averagePercent: 50,
      participationRate: 66.67,
    });
    expect(result.exams.map((e) => e.averagePercent)).toEqual([50, 50]);
  });

  it('separa provisionales y excluye evaluaciones canceladas', async () => {
    const a = await exam(10, 'COMPLETED');
    const b = await exam(10, 'CANCELLED');
    await grade(a.id, 10, 0, 5);
    await grade(a.id, 10, 1, null, 'REGISTERED');
    expect((await service.getOverview(filters())).totals).toMatchObject({
      exams: 0,
      averagePercent: null,
    });
    expect((await service.getOverview({ ...filters(), resultScope: 'ALL' })).totals).toMatchObject({
      exams: 1,
      provisionalExams: 1,
      pending: 1,
      graded: 1,
    });
    expect(b.status).toBe('CANCELLED');
  });

  it('respeta empates de vacantes aun filtrando participantes internos', async () => {
    const f = data();
    const a = await exam(10);
    await prisma.examCareerVacancy.create({
      data: { examId: a.id, careerId: f.career.id, vacancies: 1 },
    });
    await grade(a.id, 10, 0, 8);
    await grade(a.id, 10, 3, 8);
    await grade(a.id, 10, 1, 5);
    const result = await service.getOverview({ ...filters(), participantType: 'INTERNAL' });
    expect(result.simulation).toEqual({
      reached: 0,
      tiedAtCutoff: 1,
      notReached: 1,
      notConfigured: 0,
    });
  });

  it('pagina seguimiento por alumno y valida periodo inexistente', async () => {
    const a = await exam(10);
    const b = await exam(10, 'CLOSED', 1);
    await grade(a.id, 10, 0, 2);
    await grade(b.id, 10, 0, 4);
    await grade(a.id, 10, 1, 3);
    await grade(b.id, 10, 1, 4);
    const result = await service.getRisk({ ...filters(), page: 1, limit: 1 });
    expect(result.meta.total).toBe(2);
    expect(result.data[0]).toMatchObject({
      studentId: data().students[0].id,
      grades: 2,
      averagePercent: 30,
      changePoints: 20,
    });
    expect((await service.getOverview(filters())).totals.atRisk).toBe(2);
    await expect(
      service.getOverview({ ...filters(), academicPeriodId: 2147483647 }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
