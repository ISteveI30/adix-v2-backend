import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { todayDateOnly, parseDateOnly, formatDateOnly } from '../../common/utils/date.util';

import { getReceivableBalances } from '../../common/utils/receivable-balance.util';

import { CreateEnrollmentDto, EnrollmentInstallmentDto } from './dto/enrollment.dto';

import { TransferEnrollmentDto, RenegotiateEnrollmentDto } from './dto/enrollment-financial.dto';

@Injectable()
export class EnrollmentFinancialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async transfer(id: number, dto: TransferEnrollmentDto, userId: string) {
    const today = todayDateOnly();
    const operationCode = randomUUID();

    const target = dto.enrollment;
    const reason = dto.reason.trim();

    if (!reason) {
      throw new BadRequestException('Ingresa el motivo del traslado.');
    }

    const amounts = this.validateAmounts(target.tuitionAmount, target.discountAmount);

    const cardAmount = new Prisma.Decimal(target.cardAmount);

    if (cardAmount.lt(0)) {
      throw new BadRequestException('El importe del carnet no puede ser negativo.');
    }

    const installments = this.prepareInstallments(target.installments, amounts.netTuition, today);

    const startDate = parseDateOnly(target.startDate);

    const endDate = parseDateOnly(target.endDate);

    const cardDueDate = target.cardDueDate ? parseDateOnly(target.cardDueDate) : today;

    if (cardAmount.gt(0) && cardDueDate < today) {
      throw new BadRequestException('El vencimiento del carnet no puede ser anterior al traslado.');
    }

    if (startDate < today || startDate > endDate) {
      throw new BadRequestException('Las fechas de la nueva matrícula no son válidas.');
    }

    return this.prisma.$transaction(
      async (tx) => {
        const current = await this.getActiveEnrollment(tx, id);

        if (current.studentId !== target.studentId) {
          throw new BadRequestException('El traslado debe conservar el mismo estudiante.');
        }

        if (current.cycleId === target.cycleId) {
          throw new BadRequestException('Selecciona un ciclo diferente.');
        }

        if (today < current.enrollmentDate || today > current.endDate) {
          throw new ConflictException('La matrícula de origen no se encuentra vigente.');
        }

        const financial = await this.getTuitionFinancialData(tx, current);

        const credit = financial.netPaid;

        if (credit.gt(amounts.netTuition)) {
          throw new ConflictException(
            'El crédito disponible supera el costo de la nueva enseñanza.',
          );
        }

        const academic = await this.validateTargetAcademicData(
          tx,
          target,
          startDate,
          endDate,
          today,
        );

        const pending = financial.balances.filter(
          (item) => item.status === 'ACTIVE' && item.balance.gt(0),
        );

        if (pending.length > 0) {
          await tx.receivableAdjustment.createMany({
            data: pending.map((item) => ({
              accountReceivableId: item.id,
              operationCode,
              type: 'TRANSFER_OUT',
              amount: item.balance,
              reason,
              performedBy: userId,
            })),
          });
        }

        await tx.accountReceivable.updateMany({
          where: {
            enrollmentId: current.id,
            concept: 'TUITION',
            status: 'ACTIVE',
          },

          data: {
            status: 'TRANSFERRED',
          },
        });

        // Cerrar primero la matrícula anterior
        // para respetar el índice único parcial.
        await tx.enrollment.update({
          where: {
            id: current.id,
          },

          data: {
            status: 'TRANSFERRED',
            closedDate: today,
          },

          select: {
            id: true,
          },
        });

        const enrollment = await tx.enrollment.create({
          data: {
            studentId: current.studentId,
            cycleId: target.cycleId,

            ...academic,

            enrollmentDate: today,
            startDate,
            endDate,

            tuitionAmount: amounts.tuitionAmount,

            discountAmount: amounts.discountAmount,

            cardAmount,

            status: 'ACTIVE',
          },

          select: {
            id: true,
            studentId: true,
            cycleId: true,
            status: true,
          },
        });

        const receivables = installments.map((item) => ({
          studentId: current.studentId,
          enrollmentId: enrollment.id,

          concept: 'TUITION' as const,

          description: `Cuota ${item.installmentNumber}`,

          installmentNumber: item.installmentNumber,

          amount: item.amount,
          dueDate: item.dueDate,

          status: 'ACTIVE' as const,
        }));

        const created =
          receivables.length > 0
            ? await tx.accountReceivable.createManyAndReturn({
                data: receivables,

                select: {
                  id: true,
                  amount: true,
                  installmentNumber: true,
                },
              })
            : [];

        created.sort((a, b) => (a.installmentNumber ?? 0) - (b.installmentNumber ?? 0));

        let remainingCredit = credit;

        const creditAdjustments: Prisma.ReceivableAdjustmentCreateManyInput[] = [];

        for (const item of created) {
          if (remainingCredit.isZero()) {
            break;
          }

          const applied = Prisma.Decimal.min(remainingCredit, item.amount);

          if (applied.gt(0)) {
            creditAdjustments.push({
              accountReceivableId: item.id,
              operationCode,

              type: 'TRANSFER_IN',
              amount: applied,

              reason,
              performedBy: userId,
            });
          }

          remainingCredit = remainingCredit.minus(applied);
        }

        if (!remainingCredit.isZero()) {
          throw new ConflictException('No se pudo distribuir todo el crédito.');
        }

        if (creditAdjustments.length > 0) {
          await tx.receivableAdjustment.createMany({
            data: creditAdjustments,
          });
        }

        if (cardAmount.gt(0)) {
          await tx.accountReceivable.create({
            data: {
              studentId: current.studentId,
              enrollmentId: enrollment.id,
              concept: 'CARD',
              description: 'Carnet de estudiante',
              installmentNumber: null,
              amount: cardAmount,
              dueDate: cardDueDate,
              status: 'ACTIVE',
            },

            select: {
              id: true,
            },
          });
        }

        const previousData = {
          status: current.status,
          cycleId: current.cycleId,

          tuitionAmount: current.tuitionAmount.toFixed(2),

          discountAmount: current.discountAmount.toFixed(2),

          netPaid: credit.toFixed(2),

          pendingBalance: financial.balance.toFixed(2),
        };

        const newData = {
          status: 'TRANSFERRED',
          targetEnrollmentId: enrollment.id,

          targetCycleId: enrollment.cycleId,

          closedDate: formatDateOnly(today),

          operationCode,

          transferredCredit: credit.toFixed(2),

          previousBalanceClosed: financial.balance.toFixed(2),

          newNetTuition: amounts.netTuition.toFixed(2),

          newTuitionBalance: amounts.netTuition.minus(credit).toFixed(2),

          newCardAmount: cardAmount.toFixed(2),

          installments: installments.map((item) => ({
            installmentNumber: item.installmentNumber,

            amount: item.amount.toFixed(2),

            dueDate: formatDateOnly(item.dueDate),
          })),
        };

        await tx.enrollmentHistory.createMany({
          data: [
            {
              enrollmentId: current.id,

              targetEnrollmentId: enrollment.id,

              action: 'TRANSFERRED',

              previousData,
              newData,
              reason,
              performedBy: userId,
            },
            {
              enrollmentId: enrollment.id,

              action: 'CREATED',

              newData: {
                ...newData,

                status: 'ACTIVE',

                sourceEnrollmentId: current.id,

                startDate: formatDateOnly(startDate),

                endDate: formatDateOnly(endDate),
              },

              reason,
              performedBy: userId,
            },
          ],
        });

        await this.auditService.log(
          {
            module: 'ENROLLMENTS',
            action: 'TRANSFER',
            entity: 'enrollments',

            entityId: current.id,

            previousData,
            newData,

            description: reason,

            performedBy: userId,
          },
          tx,
        );

        return {
          sourceEnrollmentId: current.id,

          targetEnrollmentId: enrollment.id,

          studentId: current.studentId,

          operationCode,

          transferredCredit: credit.toFixed(2),

          previousBalanceClosed: financial.balance.toFixed(2),

          newTuitionBalance: amounts.netTuition.minus(credit).toFixed(2),

          newCardAmount: cardAmount.toFixed(2),

          newEnrollmentBalance: amounts.netTuition.minus(credit).plus(cardAmount).toFixed(2),
        };
      },

      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async renegotiate(id: number, dto: RenegotiateEnrollmentDto, userId: string) {
    const today = todayDateOnly();
    const operationCode = randomUUID();
    const reason = dto.reason.trim();

    if (!reason) {
      throw new BadRequestException('Ingresa el motivo de la renegociación.');
    }

    const amounts = this.validateAmounts(dto.tuitionAmount, dto.discountAmount);

    return this.prisma.$transaction(
      async (tx) => {
        const current = await this.getActiveEnrollment(tx, id);

        const financial = await this.getTuitionFinancialData(tx, current);

        if (amounts.netTuition.lt(financial.netPaid)) {
          throw new ConflictException('El nuevo costo no puede ser inferior al importe ya pagado.');
        }

        const newBalance = amounts.netTuition.minus(financial.netPaid);

        const installments = this.prepareInstallments(dto.installments, newBalance, today);

        const pending = financial.balances.filter(
          (item) => item.status === 'ACTIVE' && item.balance.gt(0),
        );

        if (pending.length > 0) {
          await tx.receivableAdjustment.createMany({
            data: pending.map((item) => ({
              accountReceivableId: item.id,
              operationCode,
              type: 'RESTRUCTURE_OUT',

              amount: item.balance,

              reason,
              performedBy: userId,
            })),
          });

          await tx.accountReceivable.updateMany({
            where: {
              id: {
                in: pending.map((item) => item.id),
              },

              enrollmentId: id,
              status: 'ACTIVE',
            },

            data: {
              status: 'RESTRUCTURED',
            },
          });
        }

        const lastInstallment = await tx.accountReceivable.aggregate({
          where: {
            enrollmentId: id,
            concept: 'TUITION',
          },

          _max: {
            installmentNumber: true,
          },
        });

        const offset = lastInstallment._max.installmentNumber ?? 0;

        if (installments.length > 0) {
          await tx.accountReceivable.createMany({
            data: installments.map((item, index) => ({
              studentId: current.studentId,

              enrollmentId: id,

              concept: 'TUITION',

              description: `Cuota renegociada ${index + 1}`,

              installmentNumber: offset + index + 1,

              amount: item.amount,

              dueDate: item.dueDate,

              status: 'ACTIVE',
            })),
          });
        }

        await tx.enrollment.update({
          where: {
            id,
          },

          data: {
            tuitionAmount: amounts.tuitionAmount,

            discountAmount: amounts.discountAmount,
          },

          select: {
            id: true,
          },
        });

        const previousData = {
          tuitionAmount: current.tuitionAmount.toFixed(2),

          discountAmount: current.discountAmount.toFixed(2),

          netTuition: financial.netTuition.toFixed(2),

          netPaid: financial.netPaid.toFixed(2),

          balance: financial.balance.toFixed(2),

          replacedReceivables: pending.map((item) => ({
            id: item.id,

            balance: item.balance.toFixed(2),
          })),
        };

        const newData = {
          operationCode,

          tuitionAmount: amounts.tuitionAmount.toFixed(2),

          discountAmount: amounts.discountAmount.toFixed(2),

          netTuition: amounts.netTuition.toFixed(2),

          netPaid: financial.netPaid.toFixed(2),

          balance: newBalance.toFixed(2),

          installments: installments.map((item, index) => ({
            installmentNumber: offset + index + 1,

            amount: item.amount.toFixed(2),

            dueDate: formatDateOnly(item.dueDate),
          })),
        };

        await tx.enrollmentHistory.create({
          data: {
            enrollmentId: id,
            action: 'RENEGOTIATED',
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
            action: 'ADJUST',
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
          enrollmentId: id,
          studentId: current.studentId,

          operationCode,

          previousBalance: financial.balance.toFixed(2),

          netPaid: financial.netPaid.toFixed(2),

          newNetTuition: amounts.netTuition.toFixed(2),

          newBalance: newBalance.toFixed(2),

          replacedInstallments: pending.length,

          newInstallments: installments.length,
        };
      },

      {
        isolationLevel: 'Serializable',
      },
    );
  }

  private async getActiveEnrollment(tx: Prisma.TransactionClient, id: number) {
    const enrollment = await tx.enrollment.findUnique({
      where: {
        id,
      },

      select: {
        id: true,
        studentId: true,
        cycleId: true,
        status: true,
        enrollmentDate: true,
        startDate: true,
        endDate: true,

        tuitionAmount: true,
        discountAmount: true,
        cardAmount: true,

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
          },
        },
      },
    });

    if (!enrollment) {
      throw new NotFoundException('La matrícula no existe.');
    }

    if (enrollment.status !== 'ACTIVE') {
      throw new ConflictException('La operación requiere una matrícula activa.');
    }

    if (!enrollment.student.isActive) {
      throw new ConflictException('El estudiante está inactivo.');
    }

    if (
      enrollment.cycle.status !== 'ACTIVE' ||
      enrollment.cycle.academicPeriod.status !== 'ACTIVE'
    ) {
      throw new ConflictException('El ciclo y el periodo deben estar activos.');
    }

    return enrollment;
  }

  private async getTuitionFinancialData(
    tx: Prisma.TransactionClient,
    enrollment: {
      id: number;
      studentId: number;
      tuitionAmount: Prisma.Decimal;
      discountAmount: Prisma.Decimal;
    },
  ) {
    const [allBalances, unsupportedAdjustment, incomingTransfer] = await Promise.all([
      getReceivableBalances(tx, enrollment.studentId, enrollment.id),

      tx.receivableAdjustment.findFirst({
        where: {
          accountReceivable: {
            enrollmentId: enrollment.id,
            concept: 'TUITION',
          },

          type: {
            notIn: ['RESTRUCTURE_OUT'],
          },
        },

        select: {
          id: true,
        },
      }),

      tx.enrollmentHistory.findFirst({
        where: {
          targetEnrollmentId: enrollment.id,
          action: 'TRANSFERRED',
        },

        select: {
          id: true,
        },
      }),
    ]);

    if (unsupportedAdjustment || incomingTransfer) {
      throw new ConflictException(
        'La matrícula tiene créditos trasladados o ajustes que requieren revisión financiera.',
      );
    }

    const balances = allBalances.filter((item) => item.concept === 'TUITION');

    let netPaid = new Prisma.Decimal(0);

    let balance = new Prisma.Decimal(0);

    let adjustedAmount = new Prisma.Decimal(0);

    for (const item of balances) {
      if (item.balance.lt(0) || item.netPaid.lt(0) || item.adjustedAmount.lt(0)) {
        throw new ConflictException('Existen inconsistencias financieras en la matrícula.');
      }

      if (item.status !== 'ACTIVE' && !item.balance.isZero()) {
        throw new ConflictException('Existen obligaciones inactivas con saldo pendiente.');
      }

      netPaid = netPaid.plus(item.netPaid);

      balance = balance.plus(item.balance);

      adjustedAmount = adjustedAmount.plus(item.adjustedAmount);
    }

    const netTuition = enrollment.tuitionAmount.minus(enrollment.discountAmount);

    if (!adjustedAmount.eq(netTuition) || !balance.plus(netPaid).eq(netTuition)) {
      throw new ConflictException(
        'Las obligaciones no coinciden con el costo vigente de enseñanza.',
      );
    }

    return {
      balances,
      netTuition,
      netPaid,
      balance,
    };
  }

  private validateAmounts(tuition: string, discount: string) {
    const tuitionAmount = new Prisma.Decimal(tuition);

    const discountAmount = new Prisma.Decimal(discount);

    if (tuitionAmount.lt(0) || discountAmount.lt(0)) {
      throw new BadRequestException('Los importes no pueden ser negativos.');
    }

    if (discountAmount.gt(tuitionAmount)) {
      throw new BadRequestException('El descuento no puede superar el costo de enseñanza.');
    }

    return {
      tuitionAmount,
      discountAmount,

      netTuition: tuitionAmount.minus(discountAmount),
    };
  }

  private prepareInstallments(
    input: EnrollmentInstallmentDto[],
    expectedAmount: Prisma.Decimal,
    minimumDate: Date,
  ) {
    let total = new Prisma.Decimal(0);

    const installments = input.map((item, index) => ({
      installmentNumber: index + 1,

      amount: new Prisma.Decimal(item.amount),

      dueDate: parseDateOnly(item.dueDate),
    }));

    for (let index = 0; index < installments.length; index++) {
      const item = installments[index];

      if (item.amount.lte(0)) {
        throw new BadRequestException('Las cuotas deben ser mayores a cero.');
      }

      if (item.dueDate < minimumDate) {
        throw new BadRequestException('El vencimiento no puede ser anterior a la operación.');
      }

      if (index > 0 && item.dueDate < installments[index - 1].dueDate) {
        throw new BadRequestException('Las cuotas deben estar ordenadas por vencimiento.');
      }

      total = total.plus(item.amount);
    }

    if (!total.eq(expectedAmount)) {
      throw new BadRequestException(
        `Las cuotas deben sumar exactamente S/ ${expectedAmount.toFixed(2)}.`,
      );
    }

    return installments;
  }

  private async validateTargetAcademicData(
    tx: Prisma.TransactionClient,
    dto: CreateEnrollmentDto,
    startDate: Date,
    endDate: Date,
    today: Date,
  ) {
    const cycle = await tx.cycle.findUnique({
      where: {
        id: dto.cycleId,
      },

      select: {
        status: true,
        startDate: true,
        endDate: true,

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
    });

    if (!cycle) {
      throw new NotFoundException('El ciclo de destino no existe.');
    }

    if (
      cycle.status !== 'ACTIVE' ||
      cycle.academicPeriod.status !== 'ACTIVE' ||
      !cycle.cycleType.isActive
    ) {
      throw new ConflictException('El ciclo de destino no está disponible.');
    }

    if (today > cycle.endDate || startDate < cycle.startDate || endDate > cycle.endDate) {
      throw new BadRequestException(
        'Las fechas no corresponden a la vigencia del ciclo de destino.',
      );
    }

    const cycleGroupId = dto.cycleGroupId ?? null;

    const group =
      cycleGroupId !== null
        ? await tx.cycleGroup.findUnique({
            where: {
              id: cycleGroupId,
            },

            select: {
              cycleId: true,
              areaId: true,
              shiftId: true,
              classroomId: true,
              modality: true,
              isActive: true,
            },
          })
        : null;

    if (cycleGroupId !== null && !group) {
      throw new NotFoundException('El grupo no existe.');
    }

    if (group && (!group.isActive || group.cycleId !== dto.cycleId)) {
      throw new ConflictException('El grupo no está disponible para el ciclo seleccionado.');
    }

    if (group) {
      const fields = ['areaId', 'shiftId', 'classroomId', 'modality'] as const;

      for (const field of fields) {
        if (group[field] != null && dto[field] != null && group[field] !== dto[field]) {
          throw new BadRequestException(
            'Las asignaciones no coinciden con la configuración del grupo.',
          );
        }
      }
    }

    let areaId = group?.areaId ?? dto.areaId ?? null;

    const careerId = dto.careerId ?? null;

    const shiftId = group?.shiftId ?? dto.shiftId ?? null;

    const classroomId = group?.classroomId ?? dto.classroomId ?? null;

    const modality = group?.modality ?? dto.modality ?? null;

    if (careerId !== null) {
      const career = await tx.career.findUnique({
        where: {
          id: careerId,
        },

        select: {
          areaId: true,
          isActive: true,
        },
      });

      if (!career) {
        throw new NotFoundException('La carrera no existe.');
      }

      if (!career.isActive) {
        throw new ConflictException('La carrera está inactiva.');
      }

      if (areaId !== null && areaId !== career.areaId) {
        throw new BadRequestException('La carrera no pertenece al área seleccionada.');
      }

      areaId = career.areaId;
    }

    const [area, shift, classroom] = await Promise.all([
      areaId !== null
        ? tx.area.findUnique({
            where: {
              id: areaId,
            },

            select: {
              isActive: true,
            },
          })
        : undefined,

      shiftId !== null
        ? tx.shift.findUnique({
            where: {
              id: shiftId,
            },

            select: {
              isActive: true,
            },
          })
        : undefined,

      classroomId !== null
        ? tx.classroom.findUnique({
            where: {
              id: classroomId,
            },

            select: {
              isActive: true,
            },
          })
        : undefined,
    ]);

    if (areaId !== null && !area?.isActive) {
      throw new ConflictException('El área no está disponible.');
    }

    if (shiftId !== null && !shift?.isActive) {
      throw new ConflictException('El turno no está disponible.');
    }

    if (classroomId !== null && !classroom?.isActive) {
      throw new ConflictException('El aula no está disponible.');
    }

    return {
      cycleGroupId,
      areaId,
      careerId,
      shiftId,
      classroomId,
      modality,

      targetAdmission: dto.targetAdmission?.trim() || null,

      observations: dto.observations?.trim() || null,
    };
  }
}
