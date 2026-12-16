import { Injectable, NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { getReceivableBalances } from '../../common/utils/receivable-balance.util';

@Injectable()
export class EnrollmentBalancesService {
  constructor(private readonly prisma: PrismaService) {}

  async findBalances(id: number) {
    return this.prisma.$transaction(
      async (tx) => {
        const enrollment = await tx.enrollment.findUnique({
          where: { id },

          select: {
            id: true,
            studentId: true,
            tuitionAmount: true,
            discountAmount: true,
            cardAmount: true,
            status: true,
          },
        });

        if (!enrollment) {
          throw new NotFoundException('La matrícula no existe.');
        }

        const [balances, receivables] = await Promise.all([
          getReceivableBalances(tx, enrollment.studentId, enrollment.id),

          tx.accountReceivable.findMany({
            where: {
              enrollmentId: id,
            },

            select: {
              id: true,
              description: true,
              installmentNumber: true,
              dueDate: true,
            },

            orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }, { id: 'asc' }],
          }),
        ]);

        const balancesById = new Map(balances.map((item) => [item.id, item]));

        let originalAmount = new Prisma.Decimal(0);

        let netAdjustments = new Prisma.Decimal(0);

        let netPaid = new Prisma.Decimal(0);

        let balance = new Prisma.Decimal(0);

        let pendingAmount = new Prisma.Decimal(0);

        let tuitionPaid = new Prisma.Decimal(0);

        let tuitionPending = new Prisma.Decimal(0);

        let hasInconsistencies = false;

        for (const item of balances) {
          originalAmount = originalAmount.plus(item.amount);

          netAdjustments = netAdjustments.plus(item.netAdjustments);

          netPaid = netPaid.plus(item.netPaid);

          balance = balance.plus(item.balance);

          if (item.balance.lt(0)) {
            hasInconsistencies = true;
          }

          if (item.netPaid.lt(0) || item.adjustedAmount.lt(0)) {
            hasInconsistencies = true;
          }

          if (item.status !== 'ACTIVE' && !item.balance.isZero()) {
            hasInconsistencies = true;
          }

          if (item.status === 'ACTIVE' && item.balance.gt(0)) {
            pendingAmount = pendingAmount.plus(item.balance);
          }

          if (item.concept === 'TUITION') {
            tuitionPaid = tuitionPaid.plus(item.netPaid);

            if (item.status === 'ACTIVE' && item.balance.gt(0)) {
              tuitionPending = tuitionPending.plus(item.balance);
            }
          }
        }

        const items = receivables.map((receivable) => {
          const item = balancesById.get(receivable.id);

          if (!item) {
            throw new Error('No se pudo conciliar una obligación.');
          }

          return {
            ...receivable,

            concept: item.concept,
            status: item.status,

            amount: item.amount.toFixed(2),

            netAdjustments: item.netAdjustments.toFixed(2),

            adjustedAmount: item.adjustedAmount.toFixed(2),

            netPaid: item.netPaid.toFixed(2),

            balance: item.balance.toFixed(2),

            hasPayments: item.hasPayments,

            hasAdjustments: item.hasAdjustments,
          };
        });

        return {
          enrollmentId: enrollment.id,
          studentId: enrollment.studentId,
          status: enrollment.status,

          totals: {
            contractedAmount: enrollment.tuitionAmount
              .minus(enrollment.discountAmount)
              .plus(enrollment.cardAmount)
              .toFixed(2),

            originalAmount: originalAmount.toFixed(2),

            netAdjustments: netAdjustments.toFixed(2),

            adjustedAmount: originalAmount.plus(netAdjustments).toFixed(2),

            netPaid: netPaid.toFixed(2),

            balance: balance.toFixed(2),

            pendingAmount: pendingAmount.toFixed(2),

            tuitionPaid: tuitionPaid.toFixed(2),

            tuitionPending: tuitionPending.toFixed(2),

            hasInconsistencies,
          },

          items,
        };
      },

      {
        isolationLevel: 'RepeatableRead',
      },
    );
  }
}
