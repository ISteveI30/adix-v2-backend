import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { getPagination, paginate } from '../../common/utils/pagination.util';

import { StudentsService } from '../students/students.service';

import {
  ConvertInterestedDto,
  InterestedDto,
  InterestedStatusAction,
  QueryInterestedDto,
} from './dto/interested.dto';

const interestedListSelect = {
  id: true,
  firstNames: true,
  lastNames: true,
  dni: true,
  phone: true,
  academicPeriodId: true,
  cycleTypeId: true,
  studentId: true,
  status: true,
  createdAt: true,

  academicPeriod: {
    select: {
      id: true,
      code: true,
    },
  },

  cycleType: {
    select: {
      id: true,
      name: true,
    },
  },

  student: {
    select: {
      id: true,
      code: true,
    },
  },
} satisfies Prisma.InterestedSelect;

const interestedSelect = {
  ...interestedListSelect,
  email: true,
  observations: true,
  convertedAt: true,
  archivedAt: true,
  updatedAt: true,
} satisfies Prisma.InterestedSelect;

function interestedData(dto: InterestedDto) {
  return {
    firstNames: dto.firstNames.trim(),
    lastNames: dto.lastNames?.trim() || null,
    dni: dto.dni?.trim() || null,
    phone: dto.phone?.trim() || null,
    email: dto.email?.trim().toLowerCase() || null,
    academicPeriodId: dto.academicPeriodId ?? null,
    cycleTypeId: dto.cycleTypeId ?? null,
    observations: dto.observations?.trim() || null,
  };
}

@Injectable()
export class InterestedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly studentsService: StudentsService,
  ) {}

  async findAll(dto: QueryInterestedDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const terms = dto.search?.trim().split(/\s+/).filter(Boolean);

    const where: Prisma.InterestedWhereInput = {
      status: dto.status,
      academicPeriodId: dto.academicPeriodId,
      cycleTypeId: dto.cycleTypeId,

      ...(terms?.length && {
        AND: terms.map((term) => ({
          OR: [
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
            {
              email: {
                contains: term,
                mode: 'insensitive' as const,
              },
            },
          ],
        })),
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.interested.findMany({
        where,
        skip,
        take,
        select: interestedListSelect,

        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),

      this.prisma.interested.count({
        where,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findOne(id: number) {
    const interested = await this.prisma.interested.findUnique({
      where: {
        id,
      },
      select: interestedSelect,
    });

    if (!interested) {
      throw new NotFoundException('El interesado no existe.');
    }

    return interested;
  }

  async create(dto: InterestedDto, userId: string) {
    const data = interestedData(dto);

    return this.prisma.$transaction(
      async (tx) => {
        await this.validateAssignments(tx, data.academicPeriodId, data.cycleTypeId);

        const interested = await tx.interested.create({
          data: {
            ...data,
            status: 'ACTIVE',
          },
          select: interestedSelect,
        });

        await this.auditService.log(
          {
            module: 'INTERESTED',
            action: 'CREATE',
            entity: 'interested',
            entityId: interested.id,
            newData: {
              status: interested.status,
              academicPeriodId: interested.academicPeriodId,
              cycleTypeId: interested.cycleTypeId,
            },
            description: 'Registro de interesado.',
            performedBy: userId,
          },
          tx,
        );

        return interested;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async update(id: number, dto: InterestedDto, userId: string) {
    const data = interestedData(dto);

    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.interested.findUnique({
          where: {
            id,
          },
          select: interestedSelect,
        });

        if (!current) {
          throw new NotFoundException('El interesado no existe.');
        }

        if (current.status !== 'ACTIVE') {
          throw new ConflictException('Solo se pueden editar interesados activos.');
        }

        const changedFields = (Object.keys(data) as (keyof typeof data)[]).filter(
          (key) => data[key] !== current[key],
        );

        if (changedFields.length === 0) {
          return current;
        }

        await this.validateAssignments(tx, data.academicPeriodId, data.cycleTypeId, current);

        const saved = await tx.interested.update({
          where: {
            id,
          },
          data,
          select: interestedSelect,
        });

        await this.auditService.log(
          {
            module: 'INTERESTED',
            action: 'UPDATE',
            entity: 'interested',
            entityId: id,
            newData: {
              changedFields,
            },
            description: 'Actualización de interesado.',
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

  async updateStatus(id: number, action: InterestedStatusAction, userId: string) {
    const result = await this.bulkUpdateStatus([id], action, userId);

    return {
      id,
      status: result.status,
      updated: result.updated > 0,
    };
  }

  async bulkUpdateStatus(ids: number[], action: InterestedStatusAction, userId: string) {
    const archive = action === InterestedStatusAction.ARCHIVE;

    const sourceStatus = archive ? 'ACTIVE' : 'ARCHIVED';

    const targetStatus = archive ? 'ARCHIVED' : 'ACTIVE';

    return this.prisma.$transaction(
      async (tx) => {
        const interested = await tx.interested.findMany({
          where: {
            id: {
              in: ids,
            },
          },
          select: {
            id: true,
            status: true,
          },
        });

        if (interested.length !== ids.length) {
          throw new NotFoundException('Uno o más interesados no existen.');
        }

        const invalid = interested.some(
          (item) => item.status !== sourceStatus && item.status !== targetStatus,
        );

        if (invalid) {
          throw new ConflictException('La selección contiene interesados convertidos.');
        }

        const changedIds = interested
          .filter((item) => item.status === sourceStatus)
          .map((item) => item.id);

        if (changedIds.length === 0) {
          return {
            updated: 0,
            status: targetStatus,
          };
        }

        const result = await tx.interested.updateMany({
          where: {
            id: {
              in: changedIds,
            },
            status: sourceStatus,
          },

          data: {
            status: targetStatus,
            archivedAt: archive ? new Date() : null,
          },
        });

        if (result.count !== changedIds.length) {
          throw new ConflictException(
            'Los registros cambiaron durante la operación. Actualiza el listado.',
          );
        }

        if (changedIds.length === 1) {
          await this.auditService.log(
            {
              module: 'INTERESTED',
              action: archive ? 'ARCHIVE' : 'RESTORE',
              entity: 'interested',
              entityId: changedIds[0],
              previousData: {
                status: sourceStatus,
              },
              newData: {
                status: targetStatus,
              },
              performedBy: userId,
            },
            tx,
          );
        } else {
          await this.auditService.log(
            {
              module: 'INTERESTED',
              action: 'BULK_UPDATE',
              entity: 'interested',
              previousData: {
                ids: changedIds,
                status: sourceStatus,
              },
              newData: {
                ids: changedIds,
                status: targetStatus,
                count: result.count,
              },
              description: archive
                ? 'Archivado masivo de interesados.'
                : 'Recuperación masiva de interesados.',
              performedBy: userId,
            },
            tx,
          );
        }

        return {
          updated: result.count,
          status: targetStatus,
        };
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async convert(id: number, dto: ConvertInterestedDto, userId: string) {
    const hasStudentId = dto.studentId != null;
    const hasStudentData = dto.student != null;

    if (hasStudentId === hasStudentData) {
      throw new BadRequestException('Selecciona un estudiante existente o registra uno nuevo.');
    }

    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.interested.findUnique({
          where: {
            id,
          },
          select: interestedSelect,
        });

        if (!current) {
          throw new NotFoundException('El interesado no existe.');
        }

        if (current.status !== 'ACTIVE') {
          throw new ConflictException('Solo se pueden convertir interesados activos.');
        }

        if (current.studentId !== null) {
          throw new ConflictException('El interesado ya está vinculado a un estudiante.');
        }

        let student: {
          id: number;
          code: string;
          dni: string | null;
        };

        if (dto.studentId != null) {
          const existing = await tx.student.findUnique({
            where: {
              id: dto.studentId,
            },
            select: {
              id: true,
              code: true,
              dni: true,
              isActive: true,
            },
          });

          if (!existing) {
            throw new NotFoundException('El estudiante no existe.');
          }

          if (!existing.isActive) {
            throw new ConflictException('El estudiante está inactivo.');
          }

          if (current.dni && existing.dni && current.dni !== existing.dni) {
            throw new ConflictException('El DNI del estudiante no coincide con el del interesado.');
          }

          if (current.dni) {
            const matchingStudent = await tx.student.findUnique({
              where: {
                dni: current.dni,
              },
              select: {
                id: true,
              },
            });

            if (matchingStudent && matchingStudent.id !== existing.id) {
              throw new ConflictException('El DNI del interesado pertenece a otro estudiante.');
            }
          }

          student = existing;
        } else {
          if (!dto.student) {
            throw new BadRequestException('Completa los datos del estudiante.');
          }

          const studentDni = dto.student.dni ?? current.dni;

          if (current.dni && studentDni !== current.dni) {
            throw new ConflictException(
              'El DNI no coincide con el del interesado. Corrige primero el registro.',
            );
          }

          if (studentDni) {
            const existing = await tx.student.findUnique({
              where: {
                dni: studentDni,
              },
              select: {
                id: true,
              },
            });

            if (existing) {
              throw new ConflictException(
                'Ya existe un estudiante con este DNI. Selecciona el registro existente.',
              );
            }
          }

          student = await this.studentsService.createInTransaction(
            tx,
            {
              ...dto.student,
              dni: studentDni,
            },
            userId,
          );
        }

        const saved = await tx.interested.update({
          where: {
            id,
          },

          data: {
            studentId: student.id,
            status: 'CONVERTED',
            convertedAt: new Date(),
            archivedAt: null,
          },

          select: interestedSelect,
        });

        await this.auditService.log(
          {
            module: 'INTERESTED',
            action: 'UPDATE',
            entity: 'interested',
            entityId: id,

            previousData: {
              status: current.status,
              studentId: current.studentId,
            },

            newData: {
              status: saved.status,
              studentId: student.id,
              studentCode: student.code,
              convertedAt: saved.convertedAt?.toISOString() ?? null,
            },

            description: 'Conversión de interesado a estudiante.',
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

  private async validateAssignments(
    tx: Prisma.TransactionClient,
    academicPeriodId: number | null,
    cycleTypeId: number | null,
    current?: {
      academicPeriodId: number | null;
      cycleTypeId: number | null;
    },
  ) {
    const [period, cycleType] = await Promise.all([
      academicPeriodId !== null && academicPeriodId !== current?.academicPeriodId
        ? tx.academicPeriod.findUnique({
            where: {
              id: academicPeriodId,
            },
            select: {
              status: true,
            },
          })
        : undefined,

      cycleTypeId !== null && cycleTypeId !== current?.cycleTypeId
        ? tx.cycleType.findUnique({
            where: {
              id: cycleTypeId,
            },
            select: {
              isActive: true,
            },
          })
        : undefined,
    ]);

    if (period === null) {
      throw new NotFoundException('El periodo académico no existe.');
    }

    if (period && period.status !== 'PLANNED' && period.status !== 'ACTIVE') {
      throw new ConflictException('El periodo académico seleccionado ya finalizó.');
    }

    if (cycleType === null) {
      throw new NotFoundException('El tipo de ciclo no existe.');
    }

    if (cycleType && !cycleType.isActive) {
      throw new ConflictException('El tipo de ciclo está inactivo.');
    }
  }
}
