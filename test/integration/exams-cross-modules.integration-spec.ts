import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';
import { formatDateOnly, todayDateOnly } from '../../src/common/utils/date.util';
import { StudentsService } from '../../src/modules/students/students.service';
import { GuardiansService } from '../../src/modules/guardians/guardians.service';
import { EnrollmentsService } from '../../src/modules/enrollments/enrollments.service';
import { ExamsService } from '../../src/modules/exams/exams.service';
import { ExamParticipantsService } from '../../src/modules/exams/exam-participants.service';
import { ExamGradesService } from '../../src/modules/exams/exam-grades.service';
import { GradeOperation } from '../../src/modules/exams/dto/exam-grade.dto';
import { ExamHistoryService } from '../../src/modules/exams/exam-history.service';
import { AccountsReceivableService } from '../../src/modules/accounts-receivable/accounts-receivable.service';
import { PaymentsService } from '../../src/modules/payments/payments.service';
import { PaymentReversalService } from '../../src/modules/payments/payment-reversal.service';
import { CashService } from '../../src/modules/cash/cash.service';
import { CashMovementType } from '../../src/modules/cash/dto/query-cash.dto';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Evaluaciones: integración entre módulos', () => {
  let prisma: PrismaService;
  let fixture: ExamFixture | undefined;
  let exams: ExamsService;
  let participants: ExamParticipantsService;
  let grades: ExamGradesService;
  let enrollments: EnrollmentsService;
  let history: ExamHistoryService;
  let receivables: AccountsReceivableService;
  let payments: PaymentsService;
  let reversal: PaymentReversalService;
  let cash: CashService;

  beforeAll(async () => {
    prisma = await createTestDatabase();
    const [database] = await prisma.$queryRaw<
      { name: string }[]
    >`SELECT current_database() AS name`;
    if (database.name !== 'preadixdb_v2_test') throw new Error('Base de pruebas incorrecta.');
    const audit = new AuditService(prisma);
    participants = new ExamParticipantsService(
      prisma,
      audit,
      new StudentsService(prisma, audit, {} as GuardiansService),
    );
    exams = new ExamsService(prisma, audit, participants);
    grades = new ExamGradesService(prisma, audit);
    enrollments = new EnrollmentsService(prisma, audit);
    history = new ExamHistoryService(prisma);
    receivables = new AccountsReceivableService(prisma);
    payments = new PaymentsService(prisma, audit);
    reversal = new PaymentReversalService(prisma, audit);
    cash = new CashService(prisma);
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
  async function open() {
    const f = data();
    const exam = await exams.save(
      null,
      {
        academicPeriodId: f.period.id,
        title: 'Simulacro integración cruzada',
        examType: 'MOCK',
        examDate: formatDateOnly(f.examDate),
        totalQuestions: 100,
        pointsPerCorrect: '4',
        pointsPerIncorrect: '1',
        pointsPerBlank: '0',
        defaultFee: '15',
        externalFee: '20',
        allowsExternal: true,
        cycles: [{ cycleId: f.cycle.id, allGroups: true, groupIds: [] }],
      },
      f.userId,
    );
    await exams.changeStatus(exam.id, { status: 'OPEN' }, f.userId);
    const rows = await prisma.examParticipant.findMany({
      where: { examId: exam.id },
      orderBy: { studentId: 'asc' },
    });
    return { examId: exam.id, rows };
  }
  async function obligation(participantId: number) {
    return prisma.accountReceivable.findFirstOrThrow({
      where: { examParticipantId: participantId, status: 'ACTIVE' },
    });
  }
  function paymentDto(studentId: number, accountReceivableId: number, amount: string) {
    return {
      studentId,
      idempotencyKey: randomUUID(),
      allocations: [{ accountReceivableId, amount }],
      methods: [{ paymentMethodId: data().paymentMethod.id, amount, reference: data().tag }],
    };
  }
  function cancel(examId: number) {
    return exams.changeStatus(examId, { status: 'CANCELLED', confirmed: true }, data().userId);
  }
  function checkConflicts(results: PromiseSettledResult<unknown>[]) {
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(ConflictException);
    }
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
  }

  it('cobra una evaluación, evita duplicar el pago y concilia el extorno en Caja', async () => {
    const f = data();
    const { examId, rows } = await open();
    const p = rows[0];
    const debt = await obligation(p.id);
    const date = formatDateOnly(todayDateOnly());
    const dto = paymentDto(p.studentId, debt.id, '15.00');
    const paid = await payments.create(dto, f.userId);
    expect(paid.total).toBe('15.00');
    expect(paid.allocations[0]).toMatchObject({
      concept: 'EXAM',
      academicPeriod: { id: f.period.id },
      enrollmentId: null,
    });
    const repeated = await payments.create(dto, f.userId);
    expect(repeated.repeated).toBe(true);
    expect(repeated.operationCode).toBe(paid.operationCode);
    expect((await receivables.findStudentReceivables(p.studentId)).totals.pendingAmount).toBe(
      '0.00',
    );
    await expect(cancel(examId)).rejects.toBeInstanceOf(ConflictException);
    const reason = { reason: 'Extorno de integración' };
    const reversed = await reversal.reverse(paid.operationCode, reason, f.userId);
    expect(reversed.total).toBe('15.00');
    expect((await reversal.reverse(paid.operationCode, reason, f.userId)).repeated).toBe(true);
    expect((await payments.findOperation(paid.operationCode)).status).toBe('REVERSED');
    expect((await receivables.findStudentReceivables(p.studentId)).totals.pendingAmount).toBe(
      '15.00',
    );
    const summary = await cash.getSummary({ dateFrom: date, dateTo: date });
    expect(
      summary.methods.find((method) => method.paymentMethodId === f.paymentMethod.id),
    ).toMatchObject({
      income: '15.00',
      reversals: '15.00',
      netAmount: '0.00',
      paymentCount: 1,
      reversalCount: 1,
    });
    const movements = await cash.getMovements({
      dateFrom: date,
      dateTo: date,
      page: 1,
      limit: 20,
      type: CashMovementType.ALL,
      paymentMethodId: f.paymentMethod.id,
    });
    expect(movements.meta.total).toBe(2);
    expect(movements.data.map((row) => row.signedAmount).sort()).toEqual(['-15.00', '15.00']);
    expect(movements.data.every((row) => row.originalOperationCode === paid.operationCode)).toBe(
      true,
    );
    await cancel(examId);
    expect((await receivables.findStudentReceivables(p.studentId)).totals.pendingAmount).toBe(
      '0.00',
    );
  });

  it('permite extornar un pago parcial después de un descuento válido de evaluación', async () => {
    const f = data();
    const { examId, rows } = await open();
    const p = rows[0];
    const debt = await obligation(p.id);
    const paid = await payments.create(paymentDto(p.studentId, debt.id, '10.00'), f.userId);
    await participants.discount(examId, p.id, { discountAmount: '3', confirmed: true }, f.userId);
    await reversal.reverse(paid.operationCode, { reason: 'Extorno tras descuento' }, f.userId);
    const account = await receivables.findStudentReceivables(p.studentId);
    expect(account.items.find((item) => item.id === debt.id)).toMatchObject({
      adjustedAmount: '12.00',
      netPaid: '0.00',
      balance: '12.00',
    });
    await cancel(examId);
    expect((await receivables.findStudentReceivables(p.studentId)).totals.pendingAmount).toBe(
      '0.00',
    );
  });

  it('matricula a un externo sin perder identidad, deuda ni historial académico', async () => {
    const f = data();
    const { examId } = await open();
    const student = f.students[3];
    const p = await participants.addExternal(
      examId,
      { studentId: student.id, careerId: f.career.id },
      f.userId,
    );
    await exams.changeStatus(examId, { status: 'COMPLETED' }, f.userId);
    await grades.save(
      examId,
      {
        items: [
          {
            participantId: p.id,
            operation: GradeOperation.GRADE,
            correctAnswers: 75,
            incorrectAnswers: 15,
          },
        ],
      },
      f.userId,
    );
    // El fixture tiene fechas históricas fijas. Se amplía su vigencia únicamente
    // si el reloj real de la prueba ya superó el final del ciclo.
    const today = todayDateOnly();
    const endDate = today > f.cycle.endDate ? today : f.cycle.endDate;
    if (today > f.cycle.endDate) {
      await prisma.academicPeriod.update({ where: { id: f.period.id }, data: { endDate } });
      await prisma.cycle.update({ where: { id: f.cycle.id }, data: { endDate } });
    }
    const enrollment = await enrollments.create(
      {
        studentId: student.id,
        cycleId: f.cycle.id,
        cycleGroupId: f.group.id,
        areaId: f.area.id,
        careerId: f.career.id,
        startDate: formatDateOnly(f.cycle.startDate),
        endDate: formatDateOnly(endDate),
        tuitionAmount: '0',
        discountAmount: '0',
        cardAmount: '0',
        installments: [],
      },
      f.userId,
    );
    expect(enrollment.studentId).toBe(student.id);
    const converted = await prisma.student.findUniqueOrThrow({ where: { id: student.id } });
    expect(converted).toMatchObject({ code: student.code, isExternal: false });
    const saved = await prisma.examParticipant.findUniqueOrThrow({ where: { id: p.id } });
    expect(saved).toMatchObject({
      studentId: student.id,
      enrollmentId: null,
      participantType: 'EXTERNAL',
    });
    expect(saved.score?.toFixed(2)).toBe('285.00');
    const report = await history.findHistory(student.id, { page: 1, limit: 20 });
    expect(report.data[0]).toMatchObject({ participantType: 'EXTERNAL', rank: 1 });
    expect((await receivables.findStudentReceivables(student.id)).totals.pendingAmount).toBe(
      '20.00',
    );
  });

  it('evita duplicar participantes externos y deudas bajo concurrencia', async () => {
    const f = data();
    const { examId } = await open();
    const input = { studentId: f.students[3].id };
    const results = await Promise.allSettled([
      participants.addExternal(examId, input, f.userId),
      participants.addExternal(examId, input, f.userId),
    ]);
    checkConflicts(results);
    const rows = await prisma.examParticipant.findMany({
      where: { examId, studentId: input.studentId },
    });
    expect(rows).toHaveLength(1);
    expect(
      await prisma.accountReceivable.count({
        where: { examParticipantId: rows[0].id, status: 'ACTIVE' },
      }),
    ).toBe(1);
  });

  it('protege las calificaciones simultáneas sin confirmación de corrección', async () => {
    const f = data();
    const { examId, rows } = await open();
    await exams.changeStatus(examId, { status: 'COMPLETED' }, f.userId);
    const grade = (correctAnswers: number) =>
      grades.save(
        examId,
        {
          items: [
            {
              participantId: rows[0].id,
              operation: GradeOperation.GRADE,
              correctAnswers,
              incorrectAnswers: 0,
            },
          ],
        },
        f.userId,
      );
    const results = await Promise.allSettled([grade(50), grade(75)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'rejected')
        expect([400, 409]).toContain((result.reason as { status?: number }).status);
    }
    const saved = await prisma.examParticipant.findUniqueOrThrow({ where: { id: rows[0].id } });
    expect([200, 300]).toContain(saved.score?.toNumber());
    expect(saved.correctAnswers).toBe(saved.score?.div(4).toNumber());
  });

  it('no permite confirmar simultáneamente pago y cancelación de la misma evaluación', async () => {
    const f = data();
    const { examId, rows } = await open();
    const p = rows[0];
    const debt = await obligation(p.id);
    const results = await Promise.allSettled([
      payments.create(paymentDto(p.studentId, debt.id, '15.00'), f.userId),
      cancel(examId),
    ]);
    checkConflicts(results);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const exam = await prisma.exam.findUniqueOrThrow({ where: { id: examId } });
    const obligationAfter = await prisma.accountReceivable.findUniqueOrThrow({
      where: { id: debt.id },
    });
    const count = await prisma.payment.count({ where: { performedBy: f.userId, type: 'PAYMENT' } });
    const account = await receivables.findStudentReceivables(p.studentId);
    expect(account.totals.hasInconsistencies).toBe(false);
    expect(new Prisma.Decimal(account.totals.pendingAmount).isZero()).toBe(true);
    if (results[0].status === 'fulfilled') {
      expect(exam.status).toBe('OPEN');
      expect(obligationAfter.status).toBe('ACTIVE');
      expect(count).toBe(1);
    } else {
      expect(exam.status).toBe('CANCELLED');
      expect(obligationAfter.status).toBe('CANCELLED');
      expect(count).toBe(0);
    }
  });
});
