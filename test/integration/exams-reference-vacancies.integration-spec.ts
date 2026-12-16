import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';
import { GuardiansService } from '../../src/modules/guardians/guardians.service';
import { StudentsService } from '../../src/modules/students/students.service';
import { ExamsService } from '../../src/modules/exams/exams.service';
import { ExamParticipantsService } from '../../src/modules/exams/exam-participants.service';
import { ExamResultsService } from '../../src/modules/exams/exam-results.service';
import { ReferenceVacanciesService } from '../../src/modules/exams/reference-vacancies.service';
import { SaveExamDto } from '../../src/modules/exams/dto/exam.dto';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Evaluaciones: vacantes referenciales', () => {
  let prisma: PrismaService;
  let fixture: ExamFixture | undefined;
  let exams: ExamsService;
  let references: ReferenceVacanciesService;
  let results: ExamResultsService;

  beforeAll(async () => {
    prisma = await createTestDatabase();
    const [database] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    if (database.name !== 'preadixdb_v2_test') throw new Error('Base de pruebas incorrecta.');
    const audit = new AuditService(prisma);
    const students = new StudentsService(prisma, audit, {} as GuardiansService);
    const participants = new ExamParticipantsService(prisma, audit, students);
    exams = new ExamsService(prisma, audit, participants);
    references = new ReferenceVacanciesService(prisma, audit);
    results = new ExamResultsService(prisma, audit);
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

  function data() {
    if (!fixture) throw new Error('Fixture no disponible.');
    return fixture;
  }
  function dto(overrides: Partial<SaveExamDto> = {}): SaveExamDto {
    const f = data();
    return {
      academicPeriodId: f.period.id,
      title: 'Vacantes integración',
      examType: 'MOCK',
      examDate: '2026-12-14',
      totalQuestions: 100,
      pointsPerCorrect: '4',
      pointsPerIncorrect: '1',
      pointsPerBlank: '0',
      defaultFee: '0',
      externalFee: '0',
      allowsExternal: false,
      cycles: [{ cycleId: f.cycle.id, allGroups: true, groupIds: [] }],
      ...overrides,
    };
  }
  async function ownVacancies(examId: number) {
    return prisma.examCareerVacancy.findUnique({
      where: { examId_careerId: { examId, careerId: data().career.id } },
    });
  }

  it('configura y elimina una referencia, valida cantidades y protege carreras inactivas', async () => {
    const f = data();
    await expect(references.save(f.career.id, 0, f.userId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(references.save(f.career.id, 1.5, f.userId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await references.save(f.career.id, 20, f.userId);
    expect(
      (await references.findAll()).find((row) => row.id === f.career.id)?.referenceVacancies,
    ).toBe(20);
    await references.save(f.career.id, null, f.userId);
    expect(
      (await references.findAll()).find((row) => row.id === f.career.id)?.referenceVacancies,
    ).toBeNull();
    await prisma.career.update({ where: { id: f.career.id }, data: { isActive: false } });
    await expect(references.save(f.career.id, 20, f.userId)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('copia las referencias al abrir y conserva la configuración aunque cambie el catálogo', async () => {
    const f = data();
    await references.save(f.career.id, 20, f.userId);
    const first = await exams.save(null, dto(), f.userId);
    expect(first.simulateAdmission).toBe(true);
    expect(await ownVacancies(first.id)).toBeNull();
    await exams.changeStatus(first.id, { status: 'OPEN' }, f.userId);
    expect((await ownVacancies(first.id))?.vacancies).toBe(20);
    await references.save(f.career.id, 30, f.userId);
    await exams.changeStatus(first.id, { status: 'OPEN' }, f.userId);
    expect((await ownVacancies(first.id))?.vacancies).toBe(20);
    const second = await exams.save(null, dto(), f.userId);
    await exams.changeStatus(second.id, { status: 'OPEN' }, f.userId);
    expect((await ownVacancies(second.id))?.vacancies).toBe(30);
  });

  it('no copia referencias cuando se desactiva la simulación o la evaluación es diaria', async () => {
    const f = data();
    await references.save(f.career.id, 20, f.userId);
    for (const overrides of [{ simulateAdmission: false }, { examType: 'DAILY' as const }]) {
      const exam = await exams.save(null, dto(overrides), f.userId);
      expect(exam.simulateAdmission).toBe(false);
      await exams.changeStatus(exam.id, { status: 'OPEN' }, f.userId);
      expect(await prisma.examCareerVacancy.count({ where: { examId: exam.id } })).toBe(0);
    }
  });

  it('conserva las vacantes excepcionales y permite desactivar la simulación antes del cierre', async () => {
    const f = data();
    await references.save(f.career.id, 20, f.userId);
    const exam = await exams.save(null, dto(), f.userId);
    await results.saveVacancies(
      exam.id,
      { vacancies: [{ careerId: f.career.id, vacancies: 5 }] },
      f.userId,
    );
    await exams.changeStatus(exam.id, { status: 'OPEN' }, f.userId);
    expect((await ownVacancies(exam.id))?.vacancies).toBe(5);
    await results.saveVacancies(exam.id, { vacancies: [] }, f.userId);
    expect(await ownVacancies(exam.id)).toBeNull();
    expect((await exams.findOne(exam.id)).simulateAdmission).toBe(false);
  });
});
