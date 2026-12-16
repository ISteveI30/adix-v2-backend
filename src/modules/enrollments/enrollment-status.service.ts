import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  Prisma,
  EnrollmentStatus,
  EnrollmentAction,
  AuditAction,
} from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { AuditService } from '../../common/audit/audit.service';

import { todayDateOnly, formatDateOnly } from '../../common/utils/date.util';

import { getReceivableBalances } from '../../common/utils/receivable-balance.util';

import {
  EnrollmentDebtPolicy,
  EnrollmentStatusOperation,
  UpdateEnrollmentStatusDto,
} from './dto/enrollment-status.dto';

const operations = {
  FINISH: {
    status: 'FINISHED',
    historyAction: 'FINISHED',
    auditAction: 'CLOSE',
  },

  WITHDRAW: {
    status: 'WITHDRAWN',
    historyAction: 'WITHDRAWN',
    auditAction: 'CLOSE',
  },

  CANCEL: {
    status: 'CANCELLED',
    historyAction: 'CANCELLED',
    auditAction: 'CANCEL',
  },

  REACTIVATE: {
    status: 'ACTIVE',
    historyAction: 'REACTIVATED',
    auditAction: 'REOPEN',
  },
} satisfies Record<
  EnrollmentStatusOperation,
  {
    status: EnrollmentStatus;
    historyAction: EnrollmentAction;
    auditAction: AuditAction;
  }
>;

@Injectable()
export class EnrollmentStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async updateStatus(id: number, dto: UpdateEnrollmentStatusDto, userId: string) {
    const reason = dto.reason.trim();

    if (!reason) {
      throw new BadRequestException('Ingresa el motivo de la operación.');
    }

    if (dto.action === EnrollmentStatusOperation.WITHDRAW && !dto.debtPolicy) {
      throw new BadRequestException('Selecciona qué hacer con las deudas pendientes.');
    }

    if (dto.action !== EnrollmentStatusOperation.WITHDRAW && dto.debtPolicy != null) {
      throw new BadRequestException('La política de deuda solo se utiliza en retiros.');
    }

    const today = todayDateOnly();
    const operation = operations[dto.action];

    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.enrollment.findUnique({
          where: {
            id,
          },

          select: {
            id: true,
            studentId: true,
            cycleId: true,
            enrollmentDate: true,
            startDate: true,
            endDate: true,
            closedDate: true,
            status: true,

            student: {
              select: {
                isActive: true,
              },
            },

            cycle: {
              select: {
                status: true,

                academicPeriod: {
                  select: {
                    status: true,
                  },
                },

                cycleType: {
                  select: {
                    isActive: true,
                  },
                },
              },
            },

            cycleGroup: {
              select: {
                isActive: true,
              },
            },

            area: {
              select: {
                isActive: true,
              },
            },

            career: {
              select: {
                isActive: true,
              },
            },

            shift: {
              select: {
                isActive: true,
              },
            },

            classroom: {
              select: {
                isActive: true,
              },
            },
          },
        });

        if (!current) {
          throw new NotFoundException('La matrícula no existe.');
        }

        const reactivating = dto.action === EnrollmentStatusOperation.REACTIVATE;

        if (reactivating) {
          if (current.status !== 'WITHDRAWN') {
            throw new ConflictException('Solo se pueden reactivar matrículas retiradas.');
          }
        } else if (current.status !== 'ACTIVE') {
          throw new ConflictException('La operación requiere una matrícula activa.');
        }

        if (current.cycle.status !== 'ACTIVE' || current.cycle.academicPeriod.status !== 'ACTIVE') {
          throw new ConflictException('El ciclo y el periodo académico deben estar activos.');
        }

        if (today < current.enrollmentDate) {
          throw new ConflictException(
            'La fecha de operación no puede ser anterior al registro de la matrícula.',
          );
        }

        const previousData = {
          status: current.status,

          closedDate: current.closedDate ? formatDateOnly(current.closedDate) : null,
        };

        let adjustmentOperationCode: string | null = null;

        let adjustedAmount = new Prisma.Decimal(0);

        let adjustedReceivables = 0;

        switch (dto.action) {
          case EnrollmentStatusOperation.FINISH: {
            if (today < current.endDate) {
              throw new ConflictException(
                'La matrícula todavía no alcanzó su fecha de finalización. Utiliza el retiro si el estudiante dejará de asistir antes.',
              );
            }

            break;
          }

          case EnrollmentStatusOperation.WITHDRAW: {
            if (dto.debtPolicy === EnrollmentDebtPolicy.WAIVE) {
              const result = await this.waivePendingBalance(
                tx,
                current.studentId,
                current.id,
                reason,
                userId,
              );

              adjustmentOperationCode = result.operationCode;

              adjustedAmount = result.amount;

              adjustedReceivables = result.count;
            }

            break;
          }

          case EnrollmentStatusOperation.CANCEL: {
            const result = await this.cancelEnrollmentReceivables(
              tx,
              current.studentId,
              current.id,
              reason,
              userId,
            );

            adjustmentOperationCode = result.operationCode;

            adjustedAmount = result.amount;

            adjustedReceivables = result.count;

            break;
          }

          case EnrollmentStatusOperation.REACTIVATE: {
            if (!current.student.isActive) {
              throw new ConflictException('El estudiante está inactivo.');
            }

            if (today > current.endDate) {
              throw new ConflictException('La vigencia de esta matrícula ya finalizó.');
            }

            if (
              !current.cycle.cycleType.isActive ||
              current.cycleGroup?.isActive === false ||
              current.area?.isActive === false ||
              current.career?.isActive === false ||
              current.shift?.isActive === false ||
              current.classroom?.isActive === false
            ) {
              throw new ConflictException('La matrícula tiene asignaciones académicas inactivas.');
            }

            await this.validateReactivation(tx, current.id, current.studentId);

            break;
          }
        }

        const saved = await tx.enrollment.update({
          where: {
            id,
          },

          data: {
            status: operation.status,

            closedDate: reactivating ? null : today,
          },

          select: {
            id: true,
            studentId: true,
            cycleId: true,
            status: true,
            closedDate: true,
          },
        });

        const newData = {
          status: saved.status,

          closedDate: saved.closedDate ? formatDateOnly(saved.closedDate) : null,

          debtPolicy: dto.debtPolicy ?? null,

          adjustmentOperationCode,

          adjustedAmount: adjustedAmount.toFixed(2),

          adjustedReceivables,
        };

        await tx.enrollmentHistory.create({
          data: {
            enrollmentId: id,

            action: operation.historyAction,

            previousData,
            newData,
            reason,

            performedBy: userId,
          },

          select: {
            id: true,
          },
        });

        await this.auditService.log(
          {
            module: 'ENROLLMENTS',

            action: operation.auditAction,

            entity: 'enrollments',
            entityId: id,

            previousData,
            newData,

            description: reason,

            performedBy: userId,
          },

          tx,
        );

        return {
          ...saved,

          adjustedAmount: adjustedAmount.toFixed(2),

          adjustedReceivables,

          adjustmentOperationCode,
        };
      },

      {
        isolationLevel: 'Serializable',
      },
    );
  }

  private async waivePendingBalance(
    tx: Prisma.TransactionClient,
    studentId: number,
    enrollmentId: number,
    reason: string,
    userId: string,
  ) {
    const balances = await getReceivableBalances(tx, studentId, enrollmentId);

    for (const item of balances) {
      if (item.balance.lt(0) || item.netPaid.lt(0) || item.adjustedAmount.lt(0)) {
        throw new ConflictException('Existen inconsistencias en las obligaciones económicas.');
      }

      if (item.status !== 'ACTIVE' && !item.balance.isZero()) {
        throw new ConflictException('Existe una obligación inactiva con saldo pendiente.');
      }
    }

    const pending = balances.filter((item) => item.status === 'ACTIVE' && item.balance.gt(0));

    if (pending.length === 0) {
      return {
        operationCode: null,
        amount: new Prisma.Decimal(0),
        count: 0,
      };
    }

    const operationCode = randomUUID();

    await tx.receivableAdjustment.createMany({
      data: pending.map((item) => ({
        accountReceivableId: item.id,
        operationCode,
        type: 'WAIVER',
        amount: item.balance,
        reason,
        performedBy: userId,
      })),
    });

    const total = pending.reduce(
      (sum, item) => sum.plus(item.balance),

      new Prisma.Decimal(0),
    );

    await this.auditService.log(
      {
        module: 'ACCOUNTS_RECEIVABLE',
        action: 'ADJUST',
        entity: 'receivable_adjustments',
        entityId: enrollmentId,

        newData: {
          enrollmentId,
          operationCode,
          type: 'WAIVER',

          receivables: pending.map((item) => ({
            id: item.id,

            amount: item.balance.toFixed(2),
          })),

          total: total.toFixed(2),
        },

        description: reason,
        performedBy: userId,
      },

      tx,
    );

    return {
      operationCode,
      amount: total,
      count: pending.length,
    };
  }

  private async cancelEnrollmentReceivables(
    tx: Prisma.TransactionClient,
    studentId: number,
    enrollmentId: number,
    reason: string,
    userId: string,
  ) {
    const [attendance, examParticipant, balances] = await Promise.all([
      tx.attendance.findFirst({
        where: {
          enrollmentId,
        },

        select: {
          id: true,
        },
      }),

      tx.examParticipant.findFirst({
        where: {
          enrollmentId,
        },

        select: {
          id: true,
        },
      }),

      getReceivableBalances(tx, studentId, enrollmentId),
    ]);

    if (attendance || examParticipant) {
      throw new ConflictException(
        'La matrícula tiene registros académicos. Utiliza el retiro en lugar de la cancelación.',
      );
    }

    if (balances.some((item) => item.hasPayments || item.hasAdjustments)) {
      throw new ConflictException(
        'La matrícula tiene movimientos financieros. No puede cancelarse directamente.',
      );
    }

    if (
      balances.some(
        (item) => item.status !== 'ACTIVE' || item.amount.lte(0) || !item.balance.eq(item.amount),
      )
    ) {
      throw new ConflictException('Las obligaciones económicas no permiten cancelar la matrícula.');
    }

    if (balances.length === 0) {
      return {
        operationCode: null,
        amount: new Prisma.Decimal(0),
        count: 0,
      };
    }

    const operationCode = randomUUID();

    await tx.receivableAdjustment.createMany({
      data: balances.map((item) => ({
        accountReceivableId: item.id,
        operationCode,
        type: 'DECREASE',
        amount: item.amount,
        reason,
        performedBy: userId,
      })),
    });

    const result = await tx.accountReceivable.updateMany({
      where: {
        enrollmentId,

        id: {
          in: balances.map((item) => item.id),
        },

        status: 'ACTIVE',
      },

      data: {
        status: 'CANCELLED',
      },
    });

    if (result.count !== balances.length) {
      throw new ConflictException('Las obligaciones cambiaron durante la operación.');
    }

    const total = balances.reduce(
      (sum, item) => sum.plus(item.amount),

      new Prisma.Decimal(0),
    );

    await this.auditService.log(
      {
        module: 'ACCOUNTS_RECEIVABLE',
        action: 'CANCEL',
        entity: 'accounts_receivable',
        entityId: enrollmentId,

        newData: {
          enrollmentId,
          operationCode,

          receivables: balances.map((item) => ({
            id: item.id,

            amount: item.amount.toFixed(2),
          })),

          status: 'CANCELLED',

          total: total.toFixed(2),
        },

        description: reason,
        performedBy: userId,
      },

      tx,
    );

    return {
      operationCode,
      amount: total,
      count: balances.length,
    };
  }

  private async validateReactivation(
    tx: Prisma.TransactionClient,
    enrollmentId: number,
    studentId: number,
  ) {
    const [activeEnrollment, withdrawal] = await Promise.all([
      tx.enrollment.findFirst({
        where: {
          studentId,
          status: 'ACTIVE',

          id: {
            not: enrollmentId,
          },
        },

        select: {
          id: true,
        },
      }),

      tx.enrollmentHistory.findFirst({
        where: {
          enrollmentId,
          action: 'WITHDRAWN',
        },

        select: {
          newData: true,
        },

        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);

    if (activeEnrollment) {
      throw new ConflictException('El estudiante tiene otra matrícula activa.');
    }

    const data = withdrawal?.newData;

    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      data.debtPolicy !== EnrollmentDebtPolicy.KEEP
    ) {
      throw new ConflictException(
        'Solo se pueden reactivar matrículas retiradas sin condonación de deuda.',
      );
    }
  }
}
