import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../src/database/prisma.service';
import { formatDateOnly, todayDateOnly } from '../../src/common/utils/date.util';
import { FinancialReportsService } from '../../src/modules/reports/financial-reports.service';
import { AuditService } from '../../src/common/audit/audit.service';
import { PaymentsService } from '../../src/modules/payments/payments.service';
import { PaymentReversalService } from '../../src/modules/payments/payment-reversal.service';
import { createTestDatabase } from './test-database';
import { createExamFixture, deleteExamFixture, type ExamFixture } from './fixtures/exams.fixture';

describe('Reportes financieros: integración', () => {
  let prisma: PrismaService;
  let service: FinancialReportsService;
  let payments: PaymentsService;
  let reversals: PaymentReversalService;
  let fixture: ExamFixture | undefined;

  beforeAll(async () => {
    prisma = await createTestDatabase();
    const [db] = await prisma.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (db.name !== 'preadixdb_v2_test') throw new Error('Base de pruebas incorrecta.');
    service = new FinancialReportsService(prisma);
    const audit = new AuditService(prisma);
    payments = new PaymentsService(prisma, audit);
    reversals = new PaymentReversalService(prisma, audit);
  });
  beforeEach(async () => {
    fixture = undefined;
    fixture = await createExamFixture(prisma);
  });
  afterEach(async () => {
    if (!fixture) return;
    const f = fixture;
    await prisma.$transaction(async (tx) => {
      const where = { enrollment: { cycleId: f.cycle.id } };
      await tx.paymentAllocation.deleteMany({ where: { accountReceivable: where } });
      await tx.payment.deleteMany({ where: { performedBy: f.userId, type: 'REVERSAL' } });
      await tx.payment.deleteMany({ where: { performedBy: f.userId } });
      await tx.receivableAdjustment.deleteMany({ where: { accountReceivable: where } });
    });
    await deleteExamFixture(prisma, f);
  });
  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  function data() {
    if (!fixture) throw new Error('Fixture no disponible.');
    return fixture;
  }
  async function debt(index: number, amount: string, days: number) {
    const f = data();
    const dueDate = new Date(todayDateOnly().getTime() - days * 86400000);
    return prisma.accountReceivable.create({
      data: {
        studentId: f.students[index].id,
        enrollmentId: f.enrollments[index].id,
        concept: 'OTHER',
        description: 'Prueba financiera',
        amount,
        dueDate,
      },
    });
  }
  async function pay(id: number, amount: string, studentIndex = 0) {
    const f = data();
    return payments.create(
      {
        studentId: f.students[studentIndex].id,
        idempotencyKey: randomUUID(),
        allocations: [{ accountReceivableId: id, amount }],
        methods: [{ paymentMethodId: f.paymentMethod.id, amount }],
      },
      f.userId,
    );
  }
  it('concilia varios ajustes y pagos sin multiplicar importes', async () => {
    const f = data();
    const ar = await debt(0, '100', 10);
    await prisma.receivableAdjustment.createMany({
      data: [
        {
          accountReceivableId: ar.id,
          operationCode: randomUUID(),
          type: 'INCREASE',
          amount: '10',
          reason: 'Prueba',
          performedBy: f.userId,
        },
        {
          accountReceivableId: ar.id,
          operationCode: randomUUID(),
          type: 'DECREASE',
          amount: '20',
          reason: 'Prueba',
          performedBy: f.userId,
        },
      ],
    });
    await pay(ar.id, '20');
    await pay(ar.id, '30');
    const result = await service.getOverview({ academicPeriodId: f.period.id });
    expect(result.totals).toMatchObject({
      originalAmount: '100.00',
      adjustments: '-10.00',
      obligations: '90.00',
      collected: '50.00',
      pending: '40.00',
      overdue: '40.00',
      debtors: 1,
      inconsistentReceivables: 0,
    });
    expect(result.cycles[0]).toMatchObject({ id: f.cycle.id, collected: '50.00' });
  });
  it('atribuye el cobro al periodo original y concilia extornos por fecha real', async () => {
    const f = data();
    const ar = await debt(0, '100', 50);
    const payment = await pay(ar.id, '40');
    const date = formatDateOnly(todayDateOnly());
    const cash = await service.getCashFlow({ dateFrom: date, dateTo: date });
    expect(cash.methods.find((m) => m.id === f.paymentMethod.id)).toMatchObject({
      income: '40.00',
      reversals: '0.00',
      net: '40.00',
    });
    expect(cash.periods.find((p) => p.id === f.period.id)).toMatchObject({ income: '40.00' });
    await reversals.reverse(payment.operationCode, { reason: 'Prueba de extorno' }, f.userId);
    const after = await service.getCashFlow({ dateFrom: date, dateTo: date });
    expect(after.methods.find((m) => m.id === f.paymentMethod.id)).toMatchObject({
      income: '40.00',
      reversals: '40.00',
      net: '0.00',
    });
    expect((await service.getOverview({ academicPeriodId: f.period.id })).totals).toMatchObject({
      collected: '0.00',
      pending: '100.00',
    });
  });
  it('separa deuda vigente de vencida y agrupa morosos sin duplicarlos', async () => {
    const f = data();
    await debt(0, '10', 30);
    await debt(0, '20', 31);
    await debt(1, '30', 91);
    await debt(2, '40', 0);
    const result = await service.getOverview({ academicPeriodId: f.period.id });
    expect(result.totals).toMatchObject({
      pending: '100.00',
      overdue: '60.00',
      debtors: 3,
      overdueStudents: 2,
    });
    expect(result.aging.map((r) => r.amount)).toEqual(['10.00', '20.00', '0.00', '30.00']);
    const detail = await service.getOverdue({ academicPeriodId: f.period.id, page: 1, limit: 1 });
    expect(detail.meta.total).toBe(2);
    expect(detail.data).toHaveLength(1);
    expect(detail.data[0].amount).toBe('30.00');
  });
  it('devuelve ceros y tasa indeterminada sin obligaciones y valida filtros', async () => {
    const f = data();
    expect((await service.getOverview({ academicPeriodId: f.period.id })).totals).toMatchObject({
      obligations: '0.00',
      collected: '0.00',
      collectionRate: null,
    });
    await expect(service.getOverview({ academicPeriodId: -1 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.getCashFlow({ dateFrom: '2026-12-02', dateTo: '2026-12-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
