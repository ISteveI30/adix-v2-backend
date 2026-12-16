import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { todayDateOnly } from '../../common/utils/date.util';

import { getReceivableBalances } from '../../common/utils/receivable-balance.util';

import { CreatePaymentDto } from './dto/create-payment.dto';

import { distributePayment } from './payment-distribution.util';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(dto: CreatePaymentDto, userId: string) {
    const distribution = distributePayment(dto.allocations, dto.methods);

    const operationCode = dto.idempotencyKey.toLowerCase();

    const observations = dto.observations?.trim() || null;

    const requestSnapshot = {
      studentId: dto.studentId,

      allocations: distribution.requested.map((item) => ({
        accountReceivableId: item.accountReceivableId,

        amount: item.amount.toFixed(2),
      })),

      methods: distribution.payments.map((item) => ({
        paymentMethodId: item.paymentMethodId,

        amount: item.amount.toFixed(2),
        reference: item.reference,
      })),

      observations,
    };

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const existing = await tx.payment.findUnique({
            where: {
              idempotencyKey: operationCode,
            },

            select: {
              id: true,
              operationCode: true,
            },
          });

          if (existing) {
            const audit = await tx.auditLog.findFirst({
              where: {
                module: 'PAYMENTS',
                action: 'CREATE',
                entity: 'Payment',
                entityId: existing.id,
              },

              select: {
                newData: true,
              },
            });

            const previous = audit?.newData;

            const previousRequest =
              previous && typeof previous === 'object' && !Array.isArray(previous)
                ? previous.request
                : null;

            if (
              !previousRequest ||
              JSON.stringify(previousRequest) !== JSON.stringify(requestSnapshot)
            ) {
              // JSONB no garantiza el orden de las claves.
              // Se compara nuevamente de forma estructural.
              const [comparison] = await tx.$queryRaw<{ matches: boolean }[]>`
                  SELECT EXISTS (
                    SELECT 1
                    FROM audit_logs
                    WHERE module = 'PAYMENTS'
                      AND action = 'CREATE'
                      AND entity = 'Payment'
                      AND entity_id = ${existing.id}
                      AND new_data -> 'request' =
                        ${JSON.stringify(requestSnapshot)}::jsonb
                  ) AS matches
                `;

              if (!comparison?.matches) {
                throw new ConflictException('La solicitud ya fue utilizada para otra operación.');
              }
            }

            return {
              ...(await this.readOperation(tx, existing.operationCode)),

              repeated: true,
            };
          }

          const student = await tx.student.findUnique({
            where: {
              id: dto.studentId,
            },

            select: {
              id: true,
            },
          });

          if (!student) {
            throw new NotFoundException('El estudiante no existe.');
          }

          const balances = await getReceivableBalances(tx, dto.studentId);

          const inconsistent = balances.some(
            (item) =>
              item.balance.lt(0) ||
              item.netPaid.lt(0) ||
              item.adjustedAmount.lt(0) ||
              (item.status !== 'ACTIVE' && !item.balance.isZero()),
          );

          if (inconsistent) {
            throw new ConflictException(
              'El estudiante tiene inconsistencias económicas pendientes de revisión.',
            );
          }

          const balancesById = new Map(balances.map((item) => [item.id, item]));

          for (const item of distribution.requested) {
            const receivable = balancesById.get(item.accountReceivableId);

            if (!receivable) {
              throw new BadRequestException('Una obligación no pertenece al estudiante.');
            }

            if (receivable.status !== 'ACTIVE' || receivable.balance.lte(0)) {
              throw new ConflictException(
                'Una obligación seleccionada ya no tiene saldo disponible.',
              );
            }

            if (item.amount.gt(receivable.balance)) {
              throw new ConflictException('El abono supera el saldo pendiente de una obligación.');
            }
          }

          const methodIds = [...new Set(distribution.payments.map((item) => item.paymentMethodId))];

          const methods = await tx.paymentMethod.findMany({
            where: {
              id: {
                in: methodIds,
              },

              isActive: true,
            },

            select: {
              id: true,
              name: true,
              requiresReference: true,
            },
          });

          const methodsById = new Map(methods.map((item) => [item.id, item]));

          for (const item of distribution.payments) {
            const method = methodsById.get(item.paymentMethodId);

            if (!method) {
              throw new BadRequestException('Un método de pago no está disponible.');
            }

            if (method.requiresReference && !item.reference) {
              throw new BadRequestException(`Ingresa la referencia de ${method.name}.`);
            }
          }

          const paymentDate = todayDateOnly();

          const setting = await tx.setting.findUnique({
            where: {
              key: 'receipt_prefix',
            },

            select: {
              value: true,
            },
          });

          const prefix =
            typeof setting?.value === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(setting.value)
              ? setting.value.toUpperCase()
              : 'REC';

          const [sequence] = await tx.$queryRaw<{ id: number }[]>`
              SELECT nextval(
                pg_get_serial_sequence(
                  'payments',
                  'id'
                )
              )::integer AS id
            `;

          const firstPaymentId = sequence.id;

          const receiptNumber = `${prefix}-${String(firstPaymentId).padStart(8, '0')}`;

          for (let index = 0; index < distribution.payments.length; index++) {
            const item = distribution.payments[index];

            const payment = await tx.payment.create({
              data: {
                ...(index === 0 ? { id: firstPaymentId } : {}),

                operationCode,
                receiptNumber,

                studentId: dto.studentId,

                paymentMethodId: item.paymentMethodId,

                type: 'PAYMENT',
                amount: item.amount,
                paymentDate,

                reference: item.reference,
                observations,

                idempotencyKey: index === 0 ? operationCode : null,

                performedBy: userId,
              },

              select: {
                id: true,
              },
            });

            await tx.paymentAllocation.createMany({
              data: item.allocations.map((allocation) => ({
                paymentId: payment.id,

                accountReceivableId: allocation.accountReceivableId,

                amount: allocation.amount,
              })),
            });
          }

          await this.audit.log(
            {
              module: 'PAYMENTS',
              action: 'CREATE',
              entity: 'Payment',
              entityId: firstPaymentId,

              newData: {
                operationCode,
                receiptNumber,

                total: distribution.total.toFixed(2),

                request: requestSnapshot,
              },

              description: `Registro de pago ${receiptNumber}`,

              performedBy: userId,
            },
            tx,
          );

          return {
            ...(await this.readOperation(tx, operationCode)),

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
          'La información cambió durante el registro. Verifica la operación y reintenta con el mismo identificador.',
        );
      }

      throw error;
    }
  }

  async findOperation(operationCode: string) {
    return this.prisma.$transaction(
      (tx) => this.readOperation(tx, operationCode.toLowerCase()),

      {
        isolationLevel: 'RepeatableRead',
      },
    );
  }

  private async readOperation(tx: Prisma.TransactionClient, operationCode: string) {
    const payments = await tx.payment.findMany({
      where: {
        operationCode,
        type: 'PAYMENT',
      },

      select: {
        id: true,
        operationCode: true,
        receiptNumber: true,
        amount: true,
        paymentDate: true,
        reference: true,
        observations: true,
        createdAt: true,

        student: {
          select: {
            id: true,
            code: true,
            firstNames: true,
            lastNames: true,
            dni: true,
          },
        },

        paymentMethod: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },

        reversal: {
          select: {
            id: true,
            paymentDate: true,
            reversalReason: true,
          },
        },

        allocations: {
          select: {
            id: true,
            accountReceivableId: true,
            amount: true,

            accountReceivable: {
              select: {
                id: true,
                description: true,
                concept: true,
                dueDate: true,
                enrollmentId: true,

                enrollment: {
                  select: {
                    cycle: {
                      select: {
                        name: true,

                        academicPeriod: {
                          select: {
                            id: true,
                            code: true,
                          },
                        },
                      },
                    },
                  },
                },

                examParticipant: {
                  select: {
                    exam: {
                      select: {
                        academicPeriod: {
                          select: {
                            id: true,
                            code: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },

          orderBy: {
            id: 'asc',
          },
        },
      },

      orderBy: {
        id: 'asc',
      },
    });

    if (!payments.length) {
      throw new NotFoundException('La operación de pago no existe.');
    }

    const first = payments[0];

    const total = payments.reduce(
      (sum, item) => sum.plus(item.amount),

      new Prisma.Decimal(0),
    );

    const reversedTotal = payments
      .filter((item) => item.reversal !== null)
      .reduce(
        (sum, item) => sum.plus(item.amount),

        new Prisma.Decimal(0),
      );

    const allocations = new Map<
      number,
      {
        accountReceivableId: number;
        description: string;
        concept: string;
        enrollmentId: number | null;
        academicPeriod: {
          id: number;
          code: string;
        } | null;
        cycle: string | null;
        amount: Prisma.Decimal;
      }
    >();

    for (const payment of payments) {
      for (const item of payment.allocations) {
        const previous = allocations.get(item.accountReceivableId);

        if (previous) {
          previous.amount = previous.amount.plus(item.amount);

          continue;
        }

        const receivable = item.accountReceivable;

        allocations.set(item.accountReceivableId, {
          accountReceivableId: item.accountReceivableId,

          description: receivable.description,

          concept: receivable.concept,

          enrollmentId: receivable.enrollmentId,

          academicPeriod:
            receivable.enrollment?.cycle.academicPeriod ??
            receivable.examParticipant?.exam.academicPeriod ??
            null,

          cycle: receivable.enrollment?.cycle.name ?? null,

          amount: item.amount,
        });
      }
    }

    return {
      operationCode: first.operationCode,
      receiptNumber: first.receiptNumber,
      paymentDate: first.paymentDate,
      createdAt: first.createdAt,

      student: first.student,

      observations: first.observations,

      total: total.toFixed(2),

      reversedTotal: reversedTotal.toFixed(2),

      netTotal: total.minus(reversedTotal).toFixed(2),

      status: reversedTotal.isZero()
        ? 'REGISTERED'
        : reversedTotal.equals(total)
          ? 'REVERSED'
          : 'PARTIALLY_REVERSED',

      methods: payments.map((item) => ({
        paymentId: item.id,
        method: item.paymentMethod,

        amount: item.amount.toFixed(2),

        reference: item.reference,

        reversal: item.reversal,

        allocations: item.allocations.map((allocation) => ({
          accountReceivableId: allocation.accountReceivableId,

          amount: allocation.amount.toFixed(2),
        })),
      })),

      allocations: Array.from(allocations.values()).map((item) => ({
        ...item,
        amount: item.amount.toFixed(2),
      })),
    };
  }
}
