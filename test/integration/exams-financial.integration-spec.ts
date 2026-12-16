import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { AuditService } from '../../src/common/audit/audit.service';
import { StudentsService } from '../../src/modules/students/students.service';
import { GuardiansService } from '../../src/modules/guardians/guardians.service';
import { ExamsService } from '../../src/modules/exams/exams.service';
import { ExamParticipantsService } from '../../src/modules/exams/exam-participants.service';
import { AccountsReceivableService } from '../../src/modules/accounts-receivable/accounts-receivable.service';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Evaluaciones: integración financiera', () => {
  let prisma: PrismaService;
  let fixture: ExamFixture | undefined;
  let exams: ExamsService;
  let participants: ExamParticipantsService;
  let receivables: AccountsReceivableService;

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
    receivables = new AccountsReceivableService(prisma);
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
        title: 'Simulacro financiero',
        examType: 'MOCK',
        examDate: '2026-12-14',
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
  // Movimientos controlados del fixture: no invocan PaymentsService ni CashService.
  async function payment(
    receivableId: number,
    studentId: number,
    amount: string,
    originalPaymentId?: number,
  ) {
    const f = data();
    return prisma.$transaction(async (tx) => {
      const saved = await tx.payment.create({
        data: {
          operationCode: randomUUID(),
          receiptNumber: randomUUID(),
          studentId,
          paymentMethodId: f.paymentMethod.id,
          type: originalPaymentId ? 'REVERSAL' : 'PAYMENT',
          amount,
          paymentDate: f.examDate,
          originalPaymentId: originalPaymentId ?? null,
          reversalReason: originalPaymentId ? 'Extorno de prueba' : null,
          performedBy: f.userId,
        },
      });
      await tx.paymentAllocation.create({
        data: { paymentId: saved.id, accountReceivableId: receivableId, amount },
      });
      return saved;
    });
  }

  it('genera deudas por evaluación sin vincularlas a enseñanza y las muestra en Cobranzas', async () => {
    const f = data();
    const { examId, rows } = await open();
    expect(rows).toHaveLength(3);
    await expect(
      participants.addExternal(
        examId,
        { studentId: f.students[3].id, discountAmount: '5' },
        f.userId,
      ),
    ).rejects.toMatchObject({ status: 400 });
    const external = await participants.addExternal(
      examId,
      { studentId: f.students[3].id, discountAmount: '5', confirmed: true },
      f.userId,
    );
    expect(external.feeAmount.toFixed(2)).toBe('15.00');
    await participants.load(examId, f.userId);
    const debts = await prisma.accountReceivable.findMany({
      where: { examParticipant: { examId } },
    });
    expect(debts).toHaveLength(4);
    expect(
      debts.every((d) => d.concept === 'EXAM' && d.enrollmentId === null && d.amount.eq(15)),
    ).toBe(true);
    const account = await receivables.findStudentReceivables(rows[0].studentId);
    expect(account.totals.pendingAmount).toBe('15.00');
    expect(account.items[0]).toMatchObject({
      concept: 'EXAM',
      academicPeriod: { id: f.period.id },
      exam: 'Simulacro financiero',
      collectible: true,
    });
  });

  it('aplica descuentos mediante ajustes y protege el importe pagado', async () => {
    const f = data();
    const { examId, rows } = await open();
    const p = rows[0];
    const debt = await obligation(p.id);
    await payment(debt.id, p.studentId, '10');
    await expect(
      participants.discount(examId, p.id, { discountAmount: '6', confirmed: true }, f.userId),
    ).rejects.toBeInstanceOf(ConflictException);
    await participants.discount(examId, p.id, { discountAmount: '3', confirmed: true }, f.userId);
    const account = await receivables.findStudentReceivables(p.studentId);
    expect(account.items[0]).toMatchObject({
      amount: '15.00',
      adjustedAmount: '12.00',
      netPaid: '10.00',
      balance: '2.00',
    });
    expect(
      await prisma.receivableAdjustment.count({ where: { accountReceivableId: debt.id } }),
    ).toBe(1);
  });

  it('retira, no recarga automáticamente y reincorpora sin reactivar deuda histórica', async () => {
    const f = data();
    const { examId, rows } = await open();
    const p = rows[0];
    const old = await obligation(p.id);
    const selection = { participantIds: [p.id], confirmed: true };
    await participants.remove(examId, selection, f.userId);
    await participants.load(examId, f.userId);
    expect((await prisma.examParticipant.findUniqueOrThrow({ where: { id: p.id } })).status).toBe(
      'CANCELLED',
    );
    expect(
      (await prisma.accountReceivable.findUniqueOrThrow({ where: { id: old.id } })).status,
    ).toBe('CANCELLED');
    await participants.restore(examId, { participantIds: selection.participantIds }, f.userId);
    expect((await obligation(p.id)).id).not.toBe(old.id);
    expect(await prisma.accountReceivable.count({ where: { examParticipantId: p.id } })).toBe(2);
    expect((await receivables.findStudentReceivables(p.studentId)).totals.pendingAmount).toBe(
      '15.00',
    );
  });

  it('bloquea cancelación con pago vigente y cancela atómicamente tras extorno', async () => {
    const f = data();
    const { examId, rows } = await open();
    const p = rows[0];
    const debt = await obligation(p.id);
    const paid = await payment(debt.id, p.studentId, '15');
    await expect(
      exams.changeStatus(examId, { status: 'CANCELLED' }, f.userId),
    ).rejects.toMatchObject({ status: 400 });
    const cancellation = { status: 'CANCELLED' as const, confirmed: true };
    await expect(exams.changeStatus(examId, cancellation, f.userId)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: examId } })).status).toBe('OPEN');
    expect(await prisma.examParticipant.count({ where: { examId, status: 'REGISTERED' } })).toBe(3);
    expect(
      await prisma.receivableAdjustment.count({
        where: { accountReceivable: { examParticipant: { examId } } },
      }),
    ).toBe(0);
    await payment(debt.id, p.studentId, '15', paid.id);
    await exams.changeStatus(examId, cancellation, f.userId);
    await exams.changeStatus(examId, cancellation, f.userId);
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: examId } })).status).toBe(
      'CANCELLED',
    );
    expect(await prisma.examParticipant.count({ where: { examId, status: 'CANCELLED' } })).toBe(3);
    expect(
      await prisma.accountReceivable.count({
        where: { examParticipant: { examId }, status: 'CANCELLED' },
      }),
    ).toBe(3);
    expect(
      await prisma.receivableAdjustment.count({
        where: { accountReceivable: { examParticipant: { examId } } },
      }),
    ).toBe(3);
    expect((await receivables.findStudentReceivables(p.studentId)).totals.pendingAmount).toBe(
      '0.00',
    );
    expect(await prisma.payment.count({ where: { performedBy: f.userId } })).toBe(2);
  });
});
