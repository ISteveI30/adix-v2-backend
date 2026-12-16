import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { parseDateOnly, formatDateOnly, todayDateOnly } from '../../common/utils/date.util';

import { getPagination, paginate } from '../../common/utils/pagination.util';

import {
  CreateEnrollmentDto,
  EnrollmentAcademicDto,
  QueryEnrollmentsDto,
} from './dto/enrollment.dto';

import { PaginationDto } from '../../common/dto/pagination.dto';

const enrollmentListSelect = {
  id: true,
  studentId: true,
  cycleId: true,
  cycleGroupId: true,
  enrollmentDate: true,
  startDate: true,
  endDate: true,
  status: true,
  tuitionAmount: true,
  discountAmount: true,
  cardAmount: true,

  student: {
    select: {
      id: true,
      code: true,
      firstNames: true,
      lastNames: true,
      dni: true,
      phone: true,
    },
  },

  cycle: {
    select: {
      id: true,
      name: true,

      academicPeriod: {
        select: {
          id: true,
          code: true,
        },
      },
    },
  },

  cycleGroup: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.EnrollmentSelect;

const enrollmentSelect = {
  ...enrollmentListSelect,
  areaId: true,
  careerId: true,
  shiftId: true,
  classroomId: true,
  modality: true,
  targetAdmission: true,
  observations: true,
  closedDate: true,
  createdAt: true,
  updatedAt: true,

  area: {
    select: {
      id: true,
      code: true,
      name: true,
    },
  },

  career: {
    select: {
      id: true,
      name: true,
    },
  },

  shift: {
    select: {
      id: true,
      name: true,
    },
  },

  classroom: {
    select: {
      id: true,
      code: true,
      name: true,
    },
  },
} satisfies Prisma.EnrollmentSelect;

const receivableSelect = {
  id: true,
  concept: true,
  description: true,
  installmentNumber: true,
  amount: true,
  dueDate: true,
  status: true,
} satisfies Prisma.AccountReceivableSelect;

type EnrollmentRecord = Prisma.EnrollmentGetPayload<{
  select: typeof enrollmentSelect;
}>;

function enrollmentSnapshot(enrollment: EnrollmentRecord) {
  return {
    studentId: enrollment.studentId,
    cycleId: enrollment.cycleId,
    cycleGroupId: enrollment.cycleGroupId,
    areaId: enrollment.areaId,
    careerId: enrollment.careerId,
    shiftId: enrollment.shiftId,
    classroomId: enrollment.classroomId,
    modality: enrollment.modality,
    targetAdmission: enrollment.targetAdmission,

    enrollmentDate: formatDateOnly(enrollment.enrollmentDate),

    startDate: formatDateOnly(enrollment.startDate),

    endDate: formatDateOnly(enrollment.endDate),

    closedDate: enrollment.closedDate ? formatDateOnly(enrollment.closedDate) : null,

    tuitionAmount: enrollment.tuitionAmount.toFixed(2),

    discountAmount: enrollment.discountAmount.toFixed(2),

    cardAmount: enrollment.cardAmount.toFixed(2),

    status: enrollment.status,
  };
}

@Injectable()
export class EnrollmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(dto: QueryEnrollmentsDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const terms = dto.search?.trim().split(/\s+/).filter(Boolean);

    const where: Prisma.EnrollmentWhereInput = {
      cycle: {
        academicPeriodId: dto.academicPeriodId,
      },

      cycleId: dto.cycleId,
      cycleGroupId: dto.cycleGroupId,
      studentId: dto.studentId,
      status: dto.status,

      ...(terms?.length && {
        AND: terms.map((term) => ({
          student: {
            OR: [
              {
                code: {
                  contains: term,
                  mode: 'insensitive' as const,
                },
              },
              {
                firstNames: {
                  contains: term,
                  mode: 'insensitive' as const,
                },
              },
              {
                lastNames: {
                  contains: term,
                  mode: 'insensitive' as const,
                },
              },
              {
                dni: {
                  contains: term,
                },
              },
              {
                phone: {
                  contains: term,
                },
              },
            ],
          },
        })),
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.enrollment.findMany({
        where,
        skip,
        take,
        select: enrollmentListSelect,

        orderBy: [{ enrollmentDate: 'desc' }, { id: 'desc' }],
      }),

      this.prisma.enrollment.count({
        where,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findOne(id: number) {
    const enrollment = await this.prisma.enrollment.findUnique({
      where: {
        id,
      },

      select: {
        ...enrollmentSelect,

        accountsReceivable: {
          select: receivableSelect,

          orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }, { id: 'asc' }],
        },
      },
    });

    if (!enrollment) {
      throw new NotFoundException('La matrícula no existe.');
    }

    return enrollment;
  }

  async findStudentHistory(studentId: number, dto: PaginationDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const student = await this.prisma.student.findUnique({
      where: {
        id: studentId,
      },

      select: {
        id: true,
      },
    });

    if (!student) {
      throw new NotFoundException('El estudiante no existe.');
    }

    const where = {
      studentId,
    };

    const [data, total] = await Promise.all([
      this.prisma.enrollment.findMany({
        where,
        skip,
        take,
        select: enrollmentListSelect,

        orderBy: [{ enrollmentDate: 'desc' }, { id: 'desc' }],
      }),

      this.prisma.enrollment.count({
        where,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findHistory(enrollmentId: number, dto: PaginationDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const enrollment = await this.prisma.enrollment.findUnique({
      where: {
        id: enrollmentId,
      },

      select: {
        id: true,
      },
    });

    if (!enrollment) {
      throw new NotFoundException('La matrícula no existe.');
    }

    const where = {
      enrollmentId,
    };

    const [data, total] = await Promise.all([
      this.prisma.enrollmentHistory.findMany({
        where,
        skip,
        take,

        select: {
          id: true,
          enrollmentId: true,
          targetEnrollmentId: true,
          action: true,
          previousData: true,
          newData: true,
          reason: true,
          performedBy: true,
          createdAt: true,
        },

        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),

      this.prisma.enrollmentHistory.count({
        where,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  async create(dto: CreateEnrollmentDto, userId: string) {
    const enrollmentDate = todayDateOnly();
    const startDate = parseDateOnly(dto.startDate);
    const endDate = parseDateOnly(dto.endDate);

    if (startDate > endDate) {
      throw new BadRequestException('La fecha de inicio no puede superar la fecha de fin.');
    }

    const tuitionAmount = new Prisma.Decimal(dto.tuitionAmount);

    const discountAmount = new Prisma.Decimal(dto.discountAmount);

    const cardAmount = new Prisma.Decimal(dto.cardAmount);

    if (tuitionAmount.lt(0) || discountAmount.lt(0) || cardAmount.lt(0)) {
      throw new BadRequestException('Los importes no pueden ser negativos.');
    }

    if (discountAmount.gt(tuitionAmount)) {
      throw new BadRequestException('El descuento no puede superar el costo de enseñanza.');
    }

    const netTuition = tuitionAmount.minus(discountAmount);

    const installments = dto.installments.map((item, index) => ({
      installmentNumber: index + 1,
      amount: new Prisma.Decimal(item.amount),
      dueDate: parseDateOnly(item.dueDate),
    }));

    let totalInstallments = new Prisma.Decimal(0);

    for (let index = 0; index < installments.length; index++) {
      const installment = installments[index];

      if (installment.amount.lte(0)) {
        throw new BadRequestException('Las cuotas deben tener importes mayores a cero.');
      }

      if (installment.dueDate < enrollmentDate) {
        throw new BadRequestException(
          'El vencimiento no puede ser anterior al registro de la matrícula.',
        );
      }

      if (index > 0 && installment.dueDate < installments[index - 1].dueDate) {
        throw new BadRequestException('Las cuotas deben estar ordenadas por vencimiento.');
      }

      totalInstallments = totalInstallments.plus(installment.amount);
    }

    if (!totalInstallments.eq(netTuition)) {
      throw new BadRequestException(
        `Las cuotas deben sumar exactamente S/ ${netTuition.toFixed(2)}.`,
      );
    }

    const cardDueDate = dto.cardDueDate ? parseDateOnly(dto.cardDueDate) : enrollmentDate;

    if (cardAmount.gt(0) && cardDueDate < enrollmentDate) {
      throw new BadRequestException(
        'El vencimiento del carnet no puede ser anterior a la matrícula.',
      );
    }

    return this.prisma.$transaction(
      async (tx) => {
        const [student, cycle, activeEnrollment] = await Promise.all([
          tx.student.findUnique({
            where: {
              id: dto.studentId,
            },

            select: {
              id: true,
              isActive: true,
              isExternal: true,
            },
          }),

          tx.cycle.findUnique({
            where: {
              id: dto.cycleId,
            },

            select: {
              id: true,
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
          }),

          tx.enrollment.findFirst({
            where: {
              studentId: dto.studentId,
              status: 'ACTIVE',
            },

            select: {
              id: true,
            },
          }),
        ]);

        if (!student) {
          throw new NotFoundException('El estudiante no existe.');
        }

        if (!student.isActive) {
          throw new ConflictException('El estudiante está inactivo.');
        }

        if (activeEnrollment) {
          throw new ConflictException('El estudiante ya tiene una matrícula activa.');
        }

        if (!cycle) {
          throw new NotFoundException('El ciclo no existe.');
        }

        if (cycle.status !== 'ACTIVE' || cycle.academicPeriod.status !== 'ACTIVE') {
          throw new ConflictException('El ciclo y el periodo académico deben estar activos.');
        }

        if (!cycle.cycleType.isActive) {
          throw new ConflictException('El tipo de ciclo está inactivo.');
        }

        if (enrollmentDate > cycle.endDate) {
          throw new ConflictException('El ciclo ya superó su fecha de finalización.');
        }

        if (startDate < cycle.startDate || endDate > cycle.endDate) {
          throw new BadRequestException('Las fechas deben estar dentro de la vigencia del ciclo.');
        }

        if (endDate < enrollmentDate) {
          throw new BadRequestException('La fecha de fin no puede ser anterior al registro.');
        }

        const academic = await this.resolveAcademicData(tx, dto.cycleId, dto);

        const enrollment = await tx.enrollment.create({
          data: {
            studentId: dto.studentId,
            cycleId: dto.cycleId,

            ...academic,

            enrollmentDate,
            startDate,
            endDate,

            tuitionAmount,
            discountAmount,
            cardAmount,

            status: 'ACTIVE',
          },

          select: enrollmentSelect,
        });

        if (student.isExternal) {
          await tx.student.update({ where: { id: student.id }, data: { isExternal: false } });
          await this.auditService.log(
            {
              module: 'STUDENTS',
              action: 'UPDATE',
              entity: 'students',
              entityId: student.id,
              previousData: { isExternal: true },
              newData: { isExternal: false },
              description: 'Conversión de participante externo mediante matrícula.',
              performedBy: userId,
            },
            tx,
          );
        }

        const receivables: Prisma.AccountReceivableCreateManyInput[] = installments.map((item) => ({
          studentId: student.id,
          enrollmentId: enrollment.id,

          concept: 'TUITION',

          description: `Cuota ${item.installmentNumber}`,

          installmentNumber: item.installmentNumber,

          amount: item.amount,
          dueDate: item.dueDate,
          status: 'ACTIVE',
        }));

        if (cardAmount.gt(0)) {
          receivables.push({
            studentId: student.id,
            enrollmentId: enrollment.id,
            concept: 'CARD',
            description: 'Carnet de estudiante',
            installmentNumber: null,
            amount: cardAmount,
            dueDate: cardDueDate,
            status: 'ACTIVE',
          });
        }

        if (receivables.length > 0) {
          await tx.accountReceivable.createMany({
            data: receivables,
          });
        }

        const snapshot = {
          ...enrollmentSnapshot(enrollment),

          installments: installments.map((item) => ({
            installmentNumber: item.installmentNumber,

            amount: item.amount.toFixed(2),

            dueDate: formatDateOnly(item.dueDate),
          })),

          cardDueDate: cardAmount.gt(0) ? formatDateOnly(cardDueDate) : null,
        };

        await tx.enrollmentHistory.create({
          data: {
            enrollmentId: enrollment.id,
            action: 'CREATED',
            newData: snapshot,
            performedBy: userId,
          },

          select: {
            id: true,
          },
        });

        await this.auditService.log(
          {
            module: 'ENROLLMENTS',
            action: 'CREATE',
            entity: 'enrollments',
            entityId: enrollment.id,

            newData: {
              studentId: student.id,
              cycleId: enrollment.cycleId,

              receivables: receivables.length,

              totalAmount: netTuition.plus(cardAmount).toFixed(2),
            },

            description: 'Registro de matrícula y generación de obligaciones.',

            performedBy: userId,
          },

          tx,
        );

        return tx.enrollment.findUniqueOrThrow({
          where: {
            id: enrollment.id,
          },

          select: {
            ...enrollmentSelect,

            accountsReceivable: {
              select: receivableSelect,

              orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }, { id: 'asc' }],
            },
          },
        });
      },

      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async update(id: number, dto: EnrollmentAcademicDto, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.enrollment.findUnique({
          where: {
            id,
          },

          select: {
            ...enrollmentSelect,

            cycle: {
              select: {
                id: true,
                name: true,
                status: true,

                academicPeriod: {
                  select: {
                    id: true,
                    code: true,
                    status: true,
                  },
                },
              },
            },
          },
        });

        if (!current) {
          throw new NotFoundException('La matrícula no existe.');
        }

        if (current.status !== 'ACTIVE') {
          throw new ConflictException('Solo se pueden editar matrículas activas.');
        }

        if (current.cycle.status !== 'ACTIVE' || current.cycle.academicPeriod.status !== 'ACTIVE') {
          throw new ConflictException('El ciclo o el periodo académico no está activo.');
        }

        const academic = await this.resolveAcademicData(tx, current.cycleId, dto, current);

        const changedFields = (Object.keys(academic) as (keyof typeof academic)[]).filter(
          (key) => academic[key] !== current[key],
        );

        if (changedFields.length === 0) {
          return current;
        }

        const saved = await tx.enrollment.update({
          where: {
            id,
          },

          data: academic,
          select: enrollmentSelect,
        });

        await tx.enrollmentHistory.create({
          data: {
            enrollmentId: id,
            action: 'UPDATED',

            previousData: enrollmentSnapshot(current),

            newData: {
              ...enrollmentSnapshot(saved),
              changedFields,
            },

            performedBy: userId,
          },

          select: {
            id: true,
          },
        });

        await this.auditService.log(
          {
            module: 'ENROLLMENTS',
            action: 'UPDATE',
            entity: 'enrollments',
            entityId: id,

            newData: {
              changedFields,
            },

            description: 'Actualización de información académica.',

            performedBy: userId,
          },

          tx,
        );

        return saved;
      },

      {
        isolationLevel: 'Serializable',
      },
    );
  }

  private async resolveAcademicData(
    tx: Prisma.TransactionClient,
    cycleId: number,
    dto: EnrollmentAcademicDto,
    current?: EnrollmentRecord,
  ) {
    const cycleGroupId = dto.cycleGroupId ?? null;

    const group =
      cycleGroupId !== null
        ? await tx.cycleGroup.findUnique({
            where: {
              id: cycleGroupId,
            },

            select: {
              id: true,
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

    if (group && group.cycleId !== cycleId) {
      throw new BadRequestException('El grupo no pertenece al ciclo seleccionado.');
    }

    if (group && !group.isActive) {
      throw new ConflictException('El grupo está inactivo.');
    }

    if (group?.areaId != null && dto.areaId != null && dto.areaId !== group.areaId) {
      throw new BadRequestException('El área no coincide con la configuración del grupo.');
    }

    if (group?.shiftId != null && dto.shiftId != null && dto.shiftId !== group.shiftId) {
      throw new BadRequestException('El turno no coincide con la configuración del grupo.');
    }

    if (
      group?.classroomId != null &&
      dto.classroomId != null &&
      dto.classroomId !== group.classroomId
    ) {
      throw new BadRequestException('El aula no coincide con la configuración del grupo.');
    }

    if (group?.modality != null && dto.modality != null && dto.modality !== group.modality) {
      throw new BadRequestException('La modalidad no coincide con la configuración del grupo.');
    }

    const careerId = dto.careerId ?? null;

    let areaId = group?.areaId ?? dto.areaId ?? null;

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

      if (!career.isActive && careerId !== current?.careerId) {
        throw new ConflictException('La carrera está inactiva.');
      }

      if (areaId !== null && career.areaId !== areaId) {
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

    if (area === null) {
      throw new NotFoundException('El área no existe.');
    }

    if (shift === null) {
      throw new NotFoundException('El turno no existe.');
    }

    if (classroom === null) {
      throw new NotFoundException('El aula no existe.');
    }

    if (area && !area.isActive && areaId !== current?.areaId) {
      throw new ConflictException('El área está inactiva.');
    }

    if (shift && !shift.isActive && shiftId !== current?.shiftId) {
      throw new ConflictException('El turno está inactivo.');
    }

    if (classroom && !classroom.isActive && classroomId !== current?.classroomId) {
      throw new ConflictException('El aula está inactiva.');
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
