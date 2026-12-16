import 'reflect-metadata';
import { Readable } from 'node:stream';
import { ConflictException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';
import { GuardiansService } from '../../src/modules/guardians/guardians.service';
import { StudentsService } from '../../src/modules/students/students.service';
import { ExamsService } from '../../src/modules/exams/exams.service';
import { ExamParticipantsService } from '../../src/modules/exams/exam-participants.service';
import { ExamGradesService } from '../../src/modules/exams/exam-grades.service';
import { ExamExcelService } from '../../src/modules/exams/exam-excel.service';
import { ExamResultsService } from '../../src/modules/exams/exam-results.service';
import { ExamHistoryService } from '../../src/modules/exams/exam-history.service';
import { SaveExamDto } from '../../src/modules/exams/dto/exam.dto';
import { GradeOperation } from '../../src/modules/exams/dto/exam-grade.dto';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Evaluaciones: integración académica', () => {
  let prisma: PrismaService;
  let fixture: ExamFixture | undefined;
  let exams: ExamsService;
  let participants: ExamParticipantsService;
  let grades: ExamGradesService;
  let excel: ExamExcelService;
  let results: ExamResultsService;
  let history: ExamHistoryService;

  beforeAll(async () => {
    prisma = await createTestDatabase();
    const [database] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    if (database.name !== 'preadixdb_v2_test') throw new Error('Base de pruebas incorrecta.');
    const audit = new AuditService(prisma);
    // No se registran apoderados en estas pruebas; los demás servicios son reales.
    const students = new StudentsService(prisma, audit, {} as GuardiansService);
    participants = new ExamParticipantsService(prisma, audit, students);
    exams = new ExamsService(prisma, audit, participants);
    grades = new ExamGradesService(prisma, audit);
    excel = new ExamExcelService(prisma);
    results = new ExamResultsService(prisma, audit);
    history = new ExamHistoryService(prisma);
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
      title: 'Simulacro integración',
      examType: 'MOCK',
      examDate: '2026-12-14',
      totalQuestions: 100,
      pointsPerCorrect: '4',
      pointsPerIncorrect: '1',
      pointsPerBlank: '0',
      defaultFee: '0',
      externalFee: '0',
      allowsExternal: true,
      cycles: [{ cycleId: f.cycle.id, allGroups: true, groupIds: [] }],
      ...overrides,
    };
  }
  async function open(overrides: Partial<SaveExamDto> = {}) {
    const exam = await exams.save(null, dto(overrides), data().userId);
    await exams.changeStatus(exam.id, { status: 'OPEN' }, data().userId);
    return exam.id;
  }
  async function list(examId: number) {
    return prisma.examParticipant.findMany({ where: { examId }, orderBy: { studentId: 'asc' } });
  }
  async function grading(examId: number) {
    await exams.changeStatus(examId, { status: 'COMPLETED' }, data().userId);
  }
  function grade(participantId: number, correctAnswers: number, incorrectAnswers = 0) {
    return { participantId, operation: GradeOperation.GRADE, correctAnswers, incorrectAnswers };
  }

  it('crea, edita y abre una evaluación limitada a un grupo sin duplicar participantes', async () => {
    const f = data();
    const exam = await exams.save(null, dto(), f.userId);
    await exams.save(
      exam.id,
      dto({
        title: 'Actualizada',
        cycles: [{ cycleId: f.cycle.id, allGroups: false, groupIds: [f.group.id] }],
      }),
      f.userId,
    );
    await exams.changeStatus(exam.id, { status: 'OPEN' }, f.userId);
    expect((await list(exam.id)).map((p) => p.studentId)).toEqual(
      f.students.slice(0, 2).map((s) => s.id),
    );
    expect(await participants.load(exam.id, f.userId)).toEqual({ added: 0, skipped: 2 });
    await participants.addInternal(exam.id, { enrollmentIds: [f.enrollments[2].id] }, f.userId);
    expect(await prisma.examParticipant.count({ where: { examId: exam.id } })).toBe(3);
    expect(
      await prisma.accountReceivable.count({ where: { examParticipant: { examId: exam.id } } }),
    ).toBe(0);
  });

  it('registra y reutiliza la identidad externa y rechaza un alumno con matrícula vigente', async () => {
    const f = data();
    const examId = await open();
    const external = await participants.addExternal(
      examId,
      { student: { firstNames: 'Externo nuevo', lastNames: f.tag }, careerId: f.career.id },
      f.userId,
    );
    expect(external.student.isExternal).toBe(true);
    const repeated = await participants.addExternal(
      examId,
      { studentId: external.studentId },
      f.userId,
    );
    expect(repeated.id).toBe(external.id);
    await expect(
      participants.addExternal(examId, { studentId: f.students[0].id }, f.userId),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      await prisma.examParticipant.count({ where: { examId, studentId: external.studentId } }),
    ).toBe(1);
  });

  it('rechaza el lote inválido completo y persiste buenas, malas, blancas y ausencias', async () => {
    const examId = await open();
    const [a, b, c] = await list(examId);
    await grading(examId);
    await expect(
      grades.save(examId, { items: [grade(a.id, 75, 15), grade(b.id, 99, 2)] }, data().userId),
    ).rejects.toMatchObject({ status: 400 });
    expect((await list(examId)).every((p) => p.status === 'REGISTERED' && p.score === null)).toBe(
      true,
    );
    await grades.save(
      examId,
      {
        items: [
          grade(a.id, 75, 15),
          grade(b.id, 0, 100),
          { participantId: c.id, operation: GradeOperation.ABSENT },
        ],
      },
      data().userId,
    );
    const [first, second, third] = await list(examId);
    expect(first.score?.toFixed(4)).toBe('285.0000');
    expect(first.blankAnswers).toBe(10);
    expect(second.score?.toFixed(4)).toBe('0.0000');
    expect(third.status).toBe('ABSENT');
    expect(third.score).toBeNull();
  });

  it('protege el cierre con pendientes y permite corregir tras reabrir', async () => {
    const f = data();
    const examId = await open();
    const rows = await list(examId);
    await grading(examId);
    await expect(exams.changeStatus(examId, { status: 'CLOSED' }, f.userId)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await grades.save(examId, { items: rows.map((p) => grade(p.id, 60)) }, f.userId);
    await exams.changeStatus(examId, { status: 'CLOSED' }, f.userId);
    await expect(
      grades.save(examId, { items: [grade(rows[0].id, 70)], confirmed: true }, f.userId),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      exams.changeStatus(examId, { status: 'COMPLETED' }, f.userId),
    ).rejects.toMatchObject({ status: 400 });
    await exams.changeStatus(examId, { status: 'COMPLETED', confirmed: true }, f.userId);
    await expect(
      grades.save(examId, { items: [grade(rows[0].id, 70)] }, f.userId),
    ).rejects.toMatchObject({ status: 400 });
    await grades.save(examId, { items: [grade(rows[0].id, 70)], confirmed: true }, f.userId);
    expect((await list(examId))[0].score?.toNumber()).toBe(280);
  });

  it('calcula ranking y empate en vacantes antes de aplicar filtros', async () => {
    const f = data();
    const examId = await open();
    const external = await participants.addExternal(
      examId,
      { studentId: f.students[3].id, careerId: f.career.id },
      f.userId,
    );
    const [a, b, c] = await list(examId);
    await results.saveVacancies(
      examId,
      { vacancies: [{ careerId: f.career.id, vacancies: 2 }] },
      f.userId,
    );
    await grading(examId);
    await grades.save(
      examId,
      { items: [grade(a.id, 80), grade(b.id, 75), grade(c.id, 60), grade(external.id, 75)] },
      f.userId,
    );
    const full = await results.findResults(examId, { page: 1, limit: 20 });
    expect(full.data.map((row) => row.rank)).toEqual([1, 2, 2, 4]);
    expect(
      full.data
        .filter((row) => row.rank === 2)
        .every((row) => row.simulationStatus === 'TIED_AT_CUTOFF'),
    ).toBe(true);
    const filtered = await results.findResults(examId, {
      page: 1,
      limit: 20,
      participantType: 'EXTERNAL',
    });
    expect(filtered.data).toHaveLength(1);
    expect(filtered.data[0].rank).toBe(2);
    expect(filtered.summary.ranked).toBe(4);
    const studentHistory = await history.findHistory(f.students[3].id, {
      page: 1,
      limit: 20,
      academicPeriodId: f.period.id,
    });
    expect(studentHistory.data[0]).toMatchObject({
      rank: 2,
      rankedCount: 4,
      participantType: 'EXTERNAL',
      provisional: true,
    });
  });

  it('exporta una plantilla, previsualiza sin guardar y confirma el resultado real', async () => {
    const f = data();
    const examId = await open();
    await grading(examId);
    const template = await excel.download(examId, 1, false);
    const workbook = new Workbook();
    await workbook.xlsx.read(Readable.from([template.buffer]));
    const sheet = workbook.getWorksheet('Calificaciones');
    if (!sheet) throw new Error('Plantilla sin hoja de calificaciones.');
    sheet.getCell('C4').value = 70;
    sheet.getCell('D4').value = 10;
    const preview = await excel.preview(examId, Buffer.from(await workbook.xlsx.writeBuffer()));
    expect(preview.errors).toEqual([]);
    expect(preview.canConfirm).toBe(true);
    expect(preview.requiresConfirmation).toBe(false);
    expect((await list(examId)).every((p) => p.score === null)).toBe(true);
    if (!preview.payload) throw new Error('Vista previa sin datos válidos.');
    await grades.save(examId, preview.payload, f.userId);
    expect((await list(examId)).filter((p) => p.score?.eq(270))).toHaveLength(1);
    sheet.getCell('C4').value = 71;
    const correction = await excel.preview(examId, Buffer.from(await workbook.xlsx.writeBuffer()));
    expect(correction.requiresConfirmation).toBe(true);
    expect(correction.errors).toEqual([]);
    if (!correction.payload) throw new Error('Vista previa de corrección sin datos.');
    await expect(grades.save(examId, correction.payload, f.userId)).rejects.toMatchObject({
      status: 400,
    });
    await grades.save(examId, { ...correction.payload, confirmed: true }, f.userId);
    expect((await list(examId)).filter((p) => p.score?.eq(274))).toHaveLength(1);
    expect((await excel.download(examId, 1, true)).buffer.length).toBeGreaterThan(0);
  });
});
