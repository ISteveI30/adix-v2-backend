import { ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { StudentsService } from '../students/students.service';
import { ExamParticipantsService } from './exam-participants.service';

const decimal = (value: number) => new Prisma.Decimal(value);

function setup() {
  const exam = {
    id: 1,
    title: 'Simulacro',
    examDate: new Date('2026-12-19'),
    academicPeriodId: 1,
    status: 'OPEN',
    defaultFee: decimal(5),
    externalFee: decimal(15),
    allowsExternal: true,
    academicPeriod: { status: 'ACTIVE' },
    cycles: [{ cycleId: 1, allGroups: true, groups: [] }],
  };
  const participant = {
    id: 10,
    studentId: 2,
    enrollmentId: 3,
    status: 'REGISTERED',
    score: null,
    feeAmount: decimal(5),
    discountAmount: decimal(0),
  };
  const enrollment = {
    id: 3,
    studentId: 2,
    cycleId: 1,
    cycleGroupId: null,
    areaId: null,
    careerId: null,
  };
  const tx = {
    exam: { findUnique: jest.fn().mockResolvedValue(exam) },
    enrollment: {
      findMany: jest.fn().mockResolvedValue([enrollment]),
      count: jest.fn().mockResolvedValue(1),
    },
    student: { count: jest.fn().mockResolvedValue(0) },
    examParticipant: {
      findMany: jest.fn().mockResolvedValue([]),
      createManyAndReturn: jest.fn().mockResolvedValue([participant]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue(participant),
    },
    accountReceivable: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    receivableAdjustment: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 1 }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const prisma = { $transaction: (fn: (client: typeof tx) => unknown) => fn(tx) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const service = new ExamParticipantsService(
    prisma as unknown as PrismaService,
    audit as unknown as AuditService,
    {} as StudentsService,
  );
  const balance = {
    id: 20,
    participantId: 10,
    concept: 'EXAM',
    status: 'ACTIVE',
    netPaid: decimal(0),
    adjustedAmount: decimal(5),
    balance: decimal(5),
  };
  return { service, tx, exam, participant, balance, audit };
}

const selection = { participantIds: [10], confirmed: true };

describe('Exam participants', () => {
  it('requires explicit confirmation before removal', () => {
    const { service, tx } = setup();
    expect(() => service.remove(1, { participantIds: [10] }, 'user')).toThrow();
    expect(tx.examParticipant.updateMany).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation before changing a discount', () => {
    const { service, tx } = setup();
    expect(() => service.discount(1, 10, { discountAmount: '2' }, 'user')).toThrow();
    expect(tx.receivableAdjustment.create).not.toHaveBeenCalled();
  });

  it('creates one receivable per new paid participant', async () => {
    const { service, tx } = setup();
    await expect(service.load(1, 'user')).resolves.toEqual({ added: 1, skipped: 0 });
    expect(tx.accountReceivable.createMany).toHaveBeenCalledWith({
      data: [
        {
          studentId: 2,
          examParticipantId: 10,
          concept: 'EXAM',
          description: 'Evaluación: Simulacro',
          amount: decimal(5),
          dueDate: new Date('2026-12-19'),
        },
      ],
    });
  });

  it('does not recreate a previously registered or removed participant', async () => {
    const { service, tx } = setup();
    tx.examParticipant.findMany.mockResolvedValue([{ studentId: 2, status: 'CANCELLED' }]);
    await expect(service.load(1, 'user')).resolves.toEqual({ added: 0, skipped: 1 });
    expect(tx.examParticipant.createManyAndReturn).not.toHaveBeenCalled();
    expect(tx.accountReceivable.createMany).not.toHaveBeenCalled();
  });

  it('does not create a receivable for a free exam', async () => {
    const { service, tx, participant, exam } = setup();
    exam.defaultFee = decimal(0);
    tx.examParticipant.createManyAndReturn.mockResolvedValue([
      { ...participant, feeAmount: decimal(0) },
    ]);
    await service.load(1, 'user');
    expect(tx.accountReceivable.createMany).not.toHaveBeenCalled();
  });

  it('rejects enrollment while inscriptions are closed', async () => {
    const { service, exam } = setup();
    exam.status = 'CLOSED';
    await expect(service.load(1, 'user')).rejects.toThrow(ConflictException);
  });

  it('rejects removal with an unreversed payment', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([participant]);
    tx.$queryRaw.mockResolvedValue([{ ...balance, netPaid: decimal(2), balance: decimal(3) }]);
    await expect(service.remove(1, selection, 'user')).rejects.toThrow(ConflictException);
    expect(tx.examParticipant.updateMany).not.toHaveBeenCalled();
  });

  it('cancels unpaid debt through an adjustment', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([participant]);
    tx.$queryRaw.mockResolvedValue([balance]);
    await expect(service.remove(1, selection, 'user')).resolves.toEqual({ removed: 1 });
    expect(tx.receivableAdjustment.createMany).toHaveBeenCalledTimes(1);
    expect(tx.accountReceivable.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [20] } },
      data: { status: 'CANCELLED' },
    });
  });

  it('restores a participant without reactivating old debt', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([{ ...participant, status: 'CANCELLED' }]);
    tx.$queryRaw.mockResolvedValue([
      { ...balance, status: 'CANCELLED', adjustedAmount: decimal(0), balance: decimal(0) },
    ]);
    await expect(service.restore(1, selection, 'user')).resolves.toEqual({ restored: 1 });
    expect(tx.accountReceivable.createMany).toHaveBeenCalledTimes(1);
    expect(tx.accountReceivable.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a discount below the amount already paid', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([participant]);
    tx.$queryRaw.mockResolvedValue([{ ...balance, netPaid: decimal(4), balance: decimal(1) }]);
    await expect(
      service.discount(1, 10, { discountAmount: '2', confirmed: true }, 'user'),
    ).rejects.toThrow(ConflictException);
    expect(tx.receivableAdjustment.create).not.toHaveBeenCalled();
  });

  it('uses an adjustment for a valid discount on existing debt', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([participant]);
    tx.$queryRaw.mockResolvedValue([balance]);
    await service.discount(1, 10, { discountAmount: '2', confirmed: true }, 'user');
    expect(tx.receivableAdjustment.create).toHaveBeenCalledTimes(1);
    expect(tx.accountReceivable.createMany).not.toHaveBeenCalled();
  });
});

describe('Exam cancellation', () => {
  it('cancels all unpaid participants and their obligations', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([participant]);
    tx.$queryRaw.mockResolvedValue([balance]);
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).resolves.toEqual({ removed: 1 });
    expect(tx.receivableAdjustment.createMany).toHaveBeenCalledTimes(1);
    expect(tx.examParticipant.updateMany).toHaveBeenCalledTimes(1);
  });

  it('blocks the whole cancellation when a payment remains', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([participant]);
    tx.$queryRaw.mockResolvedValue([{ ...balance, netPaid: decimal(2), balance: decimal(3) }]);
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).rejects.toThrow(ConflictException);
    expect(tx.receivableAdjustment.createMany).not.toHaveBeenCalled();
    expect(tx.examParticipant.updateMany).not.toHaveBeenCalled();
  });

  it('does not duplicate adjustments for previously cancelled participants', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([{ ...participant, status: 'CANCELLED' }]);
    tx.$queryRaw.mockResolvedValue([
      { ...balance, status: 'CANCELLED', adjustedAmount: decimal(0), balance: decimal(0) },
    ]);
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).resolves.toEqual({ removed: 0 });
    expect(tx.receivableAdjustment.createMany).not.toHaveBeenCalled();
  });

  it('rejects cancelled participants with active receivables', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([{ ...participant, status: 'CANCELLED' }]);
    tx.$queryRaw.mockResolvedValue([balance]);
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects a participant with a recorded grade', async () => {
    const { service, tx, participant } = setup();
    tx.examParticipant.findMany.mockResolvedValue([
      { ...participant, status: 'ATTENDED', score: decimal(100) },
    ]);
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).rejects.toThrow(ConflictException);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('cancels a free participation without creating adjustments', async () => {
    const { service, tx, participant } = setup();
    tx.examParticipant.findMany.mockResolvedValue([{ ...participant, feeAmount: decimal(0) }]);
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).resolves.toEqual({ removed: 1 });
    expect(tx.receivableAdjustment.createMany).not.toHaveBeenCalled();
  });

  it('rejects inconsistent debt amounts', async () => {
    const { service, tx, participant, balance } = setup();
    tx.examParticipant.findMany.mockResolvedValue([participant]);
    tx.$queryRaw.mockResolvedValue([
      { ...balance, adjustedAmount: decimal(3), balance: decimal(3) },
    ]);
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).rejects.toThrow(ConflictException);
    expect(tx.receivableAdjustment.createMany).not.toHaveBeenCalled();
  });

  it('allows an empty draft', async () => {
    const { service, tx, exam } = setup();
    exam.status = 'PLANNED';
    await expect(
      service.cancelExamInTransaction(
        tx as unknown as Prisma.TransactionClient,
        1,
        'Cancelación',
        'user',
      ),
    ).resolves.toEqual({ removed: 0 });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});
