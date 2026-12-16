import { NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { EnrollmentBalancesService } from './enrollment-balances.service';

type BalanceInput = {
  id: number;
  amount: string;
  netPaid: string;
  netAdjustments: string;
  concept?: 'TUITION' | 'CARD';
  status?: 'ACTIVE' | 'RESTRUCTURED' | 'CANCELLED';
};

function createService(rows: BalanceInput[], exists = true) {
  const tx = {
    enrollment: {
      findUnique: jest.fn().mockResolvedValue(
        exists
          ? {
              id: 1,
              studentId: 1,

              tuitionAmount: new Prisma.Decimal(1000),

              discountAmount: new Prisma.Decimal(100),

              cardAmount: new Prisma.Decimal(15),

              status: 'ACTIVE',
            }
          : null,
      ),
    },

    accountReceivable: {
      findMany: jest.fn().mockResolvedValue(
        rows.map((item) => ({
          id: item.id,
          description: `Obligación ${item.id}`,
          installmentNumber: item.id,
          dueDate: new Date('2027-01-09'),
        })),
      ),
    },

    $queryRaw: jest.fn().mockResolvedValue(
      rows.map((item) => ({
        id: item.id,

        concept: item.concept ?? 'TUITION',

        status: item.status ?? 'ACTIVE',

        amount: new Prisma.Decimal(item.amount),

        netPaid: new Prisma.Decimal(item.netPaid),

        netAdjustments: new Prisma.Decimal(item.netAdjustments),

        hasPayments: Number(item.netPaid) !== 0,

        hasAdjustments: Number(item.netAdjustments) !== 0,
      })),
    ),
  };

  const transaction = jest.fn(
    async (callback: (client: Prisma.TransactionClient) => Promise<unknown>) =>
      callback(tx as unknown as Prisma.TransactionClient),
  );

  const prisma = {
    $transaction: transaction,
  } as unknown as PrismaService;

  return new EnrollmentBalancesService(prisma);
}

describe('EnrollmentBalancesService', () => {
  it('calcula las obligaciones iniciales', async () => {
    const service = createService([
      {
        id: 1,
        amount: '900',
        netPaid: '0',
        netAdjustments: '0',
      },
      {
        id: 2,
        concept: 'CARD',
        amount: '15',
        netPaid: '0',
        netAdjustments: '0',
      },
    ]);

    const result = await service.findBalances(1);

    expect(result.totals.contractedAmount).toBe('915.00');

    expect(result.totals.pendingAmount).toBe('915.00');

    expect(result.totals.tuitionPending).toBe('900.00');

    expect(result.totals.hasInconsistencies).toBe(false);
  });

  it('considera los pagos parciales', async () => {
    const service = createService([
      {
        id: 1,
        amount: '900',
        netPaid: '300',
        netAdjustments: '0',
      },
      {
        id: 2,
        concept: 'CARD',
        amount: '15',
        netPaid: '15',
        netAdjustments: '0',
      },
    ]);

    const result = await service.findBalances(1);

    expect(result.totals.netPaid).toBe('315.00');

    expect(result.totals.pendingAmount).toBe('600.00');

    expect(result.totals.tuitionPaid).toBe('300.00');
  });

  it('conserva los pagos de cuotas reestructuradas', async () => {
    const service = createService([
      {
        id: 1,
        amount: '900',
        netPaid: '300',
        netAdjustments: '-600',
        status: 'RESTRUCTURED',
      },
      {
        id: 2,
        amount: '600',
        netPaid: '0',
        netAdjustments: '0',
      },
    ]);

    const result = await service.findBalances(1);

    expect(result.totals.originalAmount).toBe('1500.00');

    expect(result.totals.adjustedAmount).toBe('900.00');

    expect(result.totals.pendingAmount).toBe('600.00');

    expect(result.totals.netPaid).toBe('300.00');
  });

  it('considera obligaciones canceladas', async () => {
    const service = createService([
      {
        id: 1,
        amount: '900',
        netPaid: '0',
        netAdjustments: '-900',
        status: 'CANCELLED',
      },
    ]);

    const result = await service.findBalances(1);

    expect(result.totals.pendingAmount).toBe('0.00');

    expect(result.totals.hasInconsistencies).toBe(false);
  });

  it('detecta saldos negativos', async () => {
    const service = createService([
      {
        id: 1,
        amount: '100',
        netPaid: '150',
        netAdjustments: '0',
      },
    ]);

    const result = await service.findBalances(1);

    expect(result.totals.balance).toBe('-50.00');

    expect(result.totals.hasInconsistencies).toBe(true);
  });

  it('detecta obligaciones inactivas con deuda', async () => {
    const service = createService([
      {
        id: 1,
        amount: '900',
        netPaid: '300',
        netAdjustments: '-400',
        status: 'RESTRUCTURED',
      },
    ]);

    const result = await service.findBalances(1);

    expect(result.totals.hasInconsistencies).toBe(true);
  });

  it('rechaza una matrícula inexistente', async () => {
    const service = createService([], false);

    await expect(service.findBalances(999)).rejects.toBeInstanceOf(NotFoundException);
  });
});
