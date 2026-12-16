import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { AuditService } from '../../common/audit/audit.service';

import { todayDateOnly } from '../../common/utils/date.util';

import { getReceivableBalances } from '../../common/utils/receivable-balance.util';

import { ReversePaymentDto } from './dto/reverse-payment.dto';

@Injectable()
export class PaymentReversalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async reverse(operationCode: string, dto: ReversePaymentDto, userId: string) {
    const reason = dto.reason.trim();

    if (reason.length < 3 || reason.length > 1000) {
      throw new BadRequestException('Ingresa un motivo de extorno válido.');
    }

    const originalOperationCode = operationCode.toLowerCase();

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const payments = await tx.payment.findMany({
            where: {
              operationCode: originalOperationCode,
              type: 'PAYMENT',
            },

            select: {
              id: true,
              studentId: true,
              receiptNumber: true,
              paymentMethodId: true,
              amount: true,
              reference: true,
              createdAt: true,

              reversal: {
                select: {
                  id: true,
                  operationCode: true,
                  receiptNumber: true,
                  amount: true,
                  paymentDate: true,
                  reversalReason: true,
                  type: true,
                },
              },

              allocations: {
                select: {
                  accountReceivableId: true,
                  amount: true,

                  accountReceivable: {
                    select: {
                      id: true,
                      studentId: true,
                      enrollmentId: true,
                      concept: true,
                      description: true,
                      status: true,
                    },
                  },
                },
              },
            },

            orderBy: {
              id: 'asc',
            },
          });

          if (!payments.length) {
            throw new NotFoundException('El comprobante no existe.');
          }

          const first = payments[0];

          const total = payments.reduce(
            (sum, payment) => sum.plus(payment.amount),

            new Prisma.Decimal(0),
          );

          const invalidOperation = payments.some(
            (payment) =>
              payment.studentId !== first.studentId ||
              payment.receiptNumber !== first.receiptNumber ||
              payment.amount.lte(0),
          );

          if (invalidOperation) {
            throw new ConflictException('La operación presenta inconsistencias.');
          }

          const existingReversals = payments
            .map((payment) => payment.reversal)
            .filter((reversal) => reversal !== null);

          if (existingReversals.length > 0) {
            if (existingReversals.length !== payments.length) {
              throw new ConflictException(
                'El comprobante presenta un extorno parcial. Requiere revisión.',
              );
            }

            const existing = existingReversals[0];

            const validRepeatedReversal = payments.every(
              (payment) =>
                payment.reversal !== null &&
                payment.reversal.type === 'REVERSAL' &&
                payment.reversal.operationCode === existing.operationCode &&
                payment.reversal.receiptNumber === existing.receiptNumber &&
                payment.reversal.amount.equals(payment.amount) &&
                payment.reversal.reversalReason === reason,
            );

            if (!validRepeatedReversal) {
              throw new ConflictException('El comprobante ya fue extornado.');
            }

            return {
              operationCode: originalOperationCode,

              reversalOperationCode: existing.operationCode,

              originalReceiptNumber: first.receiptNumber,

              reversalReceiptNumber: existing.receiptNumber,

              studentId: first.studentId,

              reversalDate: existing.paymentDate,

              reason,

              total: total.toFixed(2),

              status: 'REVERSED' as const,

              repeated: true,
            };
          }

          const affected = new Map<number, Prisma.Decimal>();

          const tuitionEnrollmentIds = new Set<number>();

          for (const payment of payments) {
            if (!payment.allocations.length) {
              throw new ConflictException('El pago no tiene obligaciones asignadas.');
            }

            const assignedTotal = payment.allocations.reduce(
              (sum, allocation) => sum.plus(allocation.amount),

              new Prisma.Decimal(0),
            );

            if (!assignedTotal.equals(payment.amount)) {
              throw new ConflictException('El importe del pago no coincide con sus asignaciones.');
            }

            for (const allocation of payment.allocations) {
              const receivable = allocation.accountReceivable;

              if (receivable.studentId !== first.studentId) {
                throw new ConflictException('Se encontró una obligación de otro estudiante.');
              }

              if (receivable.status !== 'ACTIVE') {
                throw new ConflictException(
                  `No se puede extornar "${receivable.description}" porque su obligación fue modificada.`,
                );
              }

              if (allocation.amount.lte(0)) {
                throw new ConflictException('Se encontró una asignación inválida.');
              }

              if (receivable.concept === 'TUITION' && receivable.enrollmentId !== null) {
                tuitionEnrollmentIds.add(receivable.enrollmentId);
              }

              const current = affected.get(receivable.id) ?? new Prisma.Decimal(0);

              affected.set(receivable.id, current.plus(allocation.amount));
            }
          }

          const earliestPaymentDate = payments.reduce(
            (earliest, payment) => (payment.createdAt < earliest ? payment.createdAt : earliest),

            first.createdAt,
          );

          if (tuitionEnrollmentIds.size > 0) {
            const financialHistory = await tx.enrollmentHistory.findFirst({
              where: {
                enrollmentId: {
                  in: Array.from(tuitionEnrollmentIds),
                },

                action: {
                  in: ['TRANSFERRED', 'RENEGOTIATED'],
                },

                createdAt: {
                  gte: earliestPaymentDate,
                },
              },

              select: {
                id: true,
              },
            });

            if (financialHistory) {
              throw new ConflictException(
                'El pago está relacionado con una renegociación o traslado posterior. Requiere revisión financiera.',
              );
            }
          }

          const adjustment = await tx.receivableAdjustment.findFirst({
            where: {
              accountReceivableId: {
                in: Array.from(affected.keys()),
              },

              createdAt: {
                gte: earliestPaymentDate,
              },

              // Los cambios de costo de una evaluación conservan la obligación
              // activa. La conciliación posterior valida el saldo del extorno.
              NOT: {
                accountReceivable: { concept: 'EXAM', status: 'ACTIVE' },
                type: { in: ['INCREASE', 'DECREASE'] },
              },
            },

            select: {
              id: true,
            },
          });

          if (adjustment) {
            throw new ConflictException(
              'Las obligaciones tuvieron ajustes posteriores al pago. No se puede extornar automáticamente.',
            );
          }

          const balances = await getReceivableBalances(tx, first.studentId);

          const inconsistent = balances.some(
            (item) =>
              item.balance.lt(0) ||
              item.netPaid.lt(0) ||
              item.adjustedAmount.lt(0) ||
              (item.status !== 'ACTIVE' && !item.balance.isZero()),
          );

          if (inconsistent) {
            throw new ConflictException('El estudiante presenta inconsistencias económicas.');
          }

          const balancesById = new Map(balances.map((item) => [item.id, item]));

          for (const [receivableId, amount] of affected) {
            const balance = balancesById.get(receivableId);

            if (!balance || balance.status !== 'ACTIVE') {
              throw new ConflictException('Una obligación no está disponible para extorno.');
            }

            if (balance.netPaid.lt(amount)) {
              throw new ConflictException(
                'El importe a extornar supera el pago neto de una obligación.',
              );
            }

            const newNetPaid = balance.netPaid.minus(amount);

            const newBalance = balance.adjustedAmount.minus(newNetPaid);

            if (newNetPaid.lt(0) || newBalance.lt(0) || newBalance.gt(balance.adjustedAmount)) {
              throw new ConflictException('El extorno produciría un saldo inválido.');
            }
          }

          const reversalOperationCode = randomUUID();

          const reversalDate = todayDateOnly();

          const [sequence] = await tx.$queryRaw<{ id: number }[]>`
              SELECT nextval(
                pg_get_serial_sequence(
                  'payments',
                  'id'
                )
              )::integer AS id
            `;

          const firstReversalId = sequence.id;

          const reversalReceiptNumber = `EXT-${String(firstReversalId).padStart(8, '0')}`;

          for (let index = 0; index < payments.length; index++) {
            const original = payments[index];

            const reversal = await tx.payment.create({
              data: {
                ...(index === 0 ? { id: firstReversalId } : {}),

                operationCode: reversalOperationCode,

                receiptNumber: reversalReceiptNumber,

                studentId: original.studentId,

                paymentMethodId: original.paymentMethodId,

                originalPaymentId: original.id,

                type: 'REVERSAL',

                amount: original.amount,

                paymentDate: reversalDate,

                reference: original.reference,

                reversalReason: reason,

                performedBy: userId,
              },

              select: {
                id: true,
              },
            });

            await tx.paymentAllocation.createMany({
              data: original.allocations.map((allocation) => ({
                paymentId: reversal.id,

                accountReceivableId: allocation.accountReceivableId,

                amount: allocation.amount,
              })),
            });
          }

          await this.audit.log(
            {
              module: 'PAYMENTS',

              action: 'REVERSE',

              entity: 'Payment',

              entityId: first.id,

              previousData: {
                operationCode: originalOperationCode,

                receiptNumber: first.receiptNumber,

                status: 'REGISTERED',

                total: total.toFixed(2),
              },

              newData: {
                operationCode: originalOperationCode,

                reversalOperationCode,

                reversalReceiptNumber,

                status: 'REVERSED',

                total: total.toFixed(2),

                reason,

                affectedReceivables: Array.from(affected.entries()).map(([id, amount]) => ({
                  accountReceivableId: id,

                  amount: amount.toFixed(2),
                })),
              },

              description: `Extorno de ${first.receiptNumber}`,

              performedBy: userId,
            },
            tx,
          );

          return {
            operationCode: originalOperationCode,

            reversalOperationCode,

            originalReceiptNumber: first.receiptNumber,

            reversalReceiptNumber,

            studentId: first.studentId,

            reversalDate,

            reason,

            total: total.toFixed(2),

            status: 'REVERSED' as const,

            repeated: false,
          };
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 15000,
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.code === 'P2002')
      ) {
        throw new ConflictException(
          'La operación cambió durante el extorno. Actualiza el comprobante y vuelve a intentarlo.',
        );
      }

      throw error;
    }
  }
}
