import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { parseDateOnly, formatDateOnly } from '../../common/utils/date.util';

import { getPagination, paginate } from '../../common/utils/pagination.util';

import { GuardiansService } from '../guardians/guardians.service';

import {
  CreateStudentDto,
  QueryStudentsDto,
  StudentDto,
  StudentGuardianDto,
} from './dto/student.dto';

const studentSelect = {
  id: true,
  code: true,
  firstNames: true,
  lastNames: true,
  dni: true,
  birthDate: true,
  phone: true,
  email: true,
  address: true,
  school: true,
  observations: true,
  isActive: true,
  isExternal: true,
} satisfies Prisma.StudentSelect;

const relationshipSelect = {
  id: true,
  guardianId: true,
  relationship: true,
  isPrimary: true,

  guardian: {
    select: {
      id: true,
      firstNames: true,
      lastNames: true,
      dni: true,
      phone: true,
      alternativePhone: true,
      email: true,
      address: true,
      observations: true,
      isActive: true,
    },
  },
} satisfies Prisma.StudentGuardianSelect;

function studentData(dto: StudentDto) {
  const birthDate = dto.birthDate ? parseDateOnly(dto.birthDate) : null;

  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  if (birthDate && formatDateOnly(birthDate) > today) {
    throw new BadRequestException('La fecha de nacimiento no puede ser futura.');
  }

  return {
    firstNames: dto.firstNames.trim(),
    lastNames: dto.lastNames.trim(),
    dni: dto.dni?.trim() || null,
    birthDate,
    phone: dto.phone?.trim() || null,
    email: dto.email?.trim().toLowerCase() || null,
    address: dto.address?.trim() || null,
    school: dto.school?.trim() || null,
    observations: dto.observations?.trim() || null,
  };
}

@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly guardiansService: GuardiansService,
  ) {}

  async findAll(dto: QueryStudentsDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const terms = dto.search?.trim().split(/\s+/).filter(Boolean);

    const where: Prisma.StudentWhereInput = {
      isActive: dto.isActive,
      isExternal: dto.includeExternal ? undefined : false,

      ...(terms?.length && {
        AND: terms.map((term) => ({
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
        })),
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        skip,
        take,

        select: {
          id: true,
          code: true,
          firstNames: true,
          lastNames: true,
          dni: true,
          phone: true,
          isActive: true,
          isExternal: true,
        },

        orderBy: [{ lastNames: 'asc' }, { firstNames: 'asc' }, { id: 'asc' }],
      }),

      this.prisma.student.count({
        where,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findOne(id: number) {
    const student = await this.prisma.student.findUnique({
      where: {
        id,
      },

      select: {
        ...studentSelect,

        guardians: {
          select: relationshipSelect,

          orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
        },

        _count: {
          select: {
            enrollments: true,
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException('El estudiante no existe.');
    }

    return student;
  }

  async create(dto: CreateStudentDto, userId: string) {
    return this.prisma.$transaction((tx) => this.createInTransaction(tx, dto, userId), {
      isolationLevel: 'Serializable',
    });
  }

  async createInTransaction(
    tx: Prisma.TransactionClient,
    dto: CreateStudentDto,
    userId: string,
    isExternal = false,
  ) {
    const data = studentData(dto);
    const guardians = dto.guardians ?? [];

    this.validateGuardianInputs(guardians);

    await this.validateDni(tx, data.dni);

    const setting = await tx.setting.findUnique({
      where: {
        key: 'student_code_prefix',
      },

      select: {
        value: true,
      },
    });

    const prefix = setting?.value;

    if (typeof prefix !== 'string' || !/^[A-Z0-9]{1,8}$/.test(prefix)) {
      throw new InternalServerErrorException(
        'El prefijo de estudiante no está configurado correctamente.',
      );
    }

    const [sequence] = await tx.$queryRaw<{ id: number }[]>`
      SELECT nextval(
        pg_get_serial_sequence('students', 'id')
      )::integer AS id
    `;

    if (!sequence) {
      throw new InternalServerErrorException('No se pudo generar el código del estudiante.');
    }

    const id = sequence.id;
    const code = `${prefix}${String(id).padStart(6, '0')}`;

    const student = await tx.student.create({
      data: {
        id,
        code,
        isExternal,
        ...data,
      },

      select: studentSelect,
    });

    await this.auditService.log(
      {
        module: 'STUDENTS',
        action: 'CREATE',
        entity: 'students',
        entityId: student.id,

        newData: {
          code: student.code,
          isExternal,
        },

        performedBy: userId,
      },
      tx,
    );

    if (guardians.length > 0) {
      await this.syncGuardians(tx, student.id, guardians, userId);
    }

    return tx.student.findUniqueOrThrow({
      where: {
        id: student.id,
      },

      select: {
        ...studentSelect,

        guardians: {
          select: relationshipSelect,

          orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
        },

        _count: {
          select: {
            enrollments: true,
          },
        },
      },
    });
  }

  async update(id: number, dto: StudentDto, userId: string) {
    const data = studentData(dto);

    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.student.findUnique({
          where: {
            id,
          },

          select: studentSelect,
        });

        if (!current) {
          throw new NotFoundException('El estudiante no existe.');
        }

        if (data.dni !== current.dni) {
          await this.validateDni(tx, data.dni, id);
        }

        const changedFields = (Object.keys(data) as (keyof typeof data)[]).filter((key) => {
          if (key === 'birthDate') {
            return data.birthDate?.getTime() !== current.birthDate?.getTime();
          }

          return data[key] !== current[key];
        });

        if (changedFields.length === 0) {
          return current;
        }

        const saved = await tx.student.update({
          where: {
            id,
          },

          data,
          select: studentSelect,
        });

        await this.auditService.log(
          {
            module: 'STUDENTS',
            action: 'UPDATE',
            entity: 'students',
            entityId: id,

            newData: {
              changedFields,
            },

            description: 'Actualización de datos personales.',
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

  async updateStatus(id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.student.findUnique({
          where: {
            id,
          },

          select: studentSelect,
        });

        if (!current) {
          throw new NotFoundException('El estudiante no existe.');
        }

        if (current.isActive === isActive) {
          return current;
        }

        if (!isActive) {
          const enrollment = await tx.enrollment.findFirst({
            where: {
              studentId: id,
              status: 'ACTIVE',
            },

            select: {
              id: true,
            },
          });

          if (enrollment) {
            throw new ConflictException('El estudiante tiene una matrícula activa.');
          }
        }

        if (isActive) {
          const inactiveGuardian = await tx.studentGuardian.findFirst({
            where: {
              studentId: id,

              guardian: {
                isActive: false,
              },
            },

            select: {
              id: true,
            },
          });

          if (inactiveGuardian) {
            throw new ConflictException(
              'El estudiante tiene apoderados inactivos. Actualiza sus relaciones familiares o reactiva los apoderados.',
            );
          }
        }

        const saved = await tx.student.update({
          where: {
            id,
          },

          data: {
            isActive,
          },

          select: studentSelect,
        });

        await this.auditService.log(
          {
            module: 'STUDENTS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'students',
            entityId: id,

            previousData: {
              isActive: current.isActive,
            },

            newData: {
              isActive,
            },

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

  async findGuardians(studentId: number) {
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

    return this.prisma.studentGuardian.findMany({
      where: {
        studentId,
      },

      select: relationshipSelect,

      orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
    });
  }

  async updateGuardians(studentId: number, guardians: StudentGuardianDto[], userId: string) {
    this.validateGuardianInputs(guardians);

    return this.prisma.$transaction(
      async (tx) => {
        const student = await tx.student.findUnique({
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

        await this.syncGuardians(tx, studentId, guardians, userId);

        return tx.studentGuardian.findMany({
          where: {
            studentId,
          },

          select: relationshipSelect,

          orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
        });
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  private async validateDni(tx: Prisma.TransactionClient, dni: string | null, studentId?: number) {
    if (!dni) return;

    const existing = await tx.student.findUnique({
      where: {
        dni,
      },

      select: {
        id: true,
      },
    });

    if (existing && existing.id !== studentId) {
      throw new ConflictException('Ya existe un estudiante con este DNI.');
    }
  }

  private validateGuardianInputs(guardians: StudentGuardianDto[]) {
    const primaryCount = guardians.filter((guardian) => guardian.isPrimary === true).length;

    if (primaryCount > 1) {
      throw new BadRequestException('Solo puede existir un apoderado principal.');
    }

    const ids = new Set<number>();
    const dnis = new Set<string>();

    for (const item of guardians) {
      const hasId = item.guardianId != null;
      const hasData = item.guardian != null;

      if (hasId === hasData) {
        throw new BadRequestException('Selecciona un apoderado existente o registra uno nuevo.');
      }

      if (item.guardianId != null) {
        if (ids.has(item.guardianId)) {
          throw new BadRequestException('No se puede repetir un mismo apoderado.');
        }

        ids.add(item.guardianId);
      }

      const dni = item.guardian?.dni;

      if (dni) {
        if (dnis.has(dni)) {
          throw new BadRequestException('No se puede repetir el DNI de un apoderado.');
        }

        dnis.add(dni);
      }
    }
  }

  private async syncGuardians(
    tx: Prisma.TransactionClient,
    studentId: number,
    inputs: StudentGuardianDto[],
    userId: string,
  ) {
    const current = await tx.studentGuardian.findMany({
      where: {
        studentId,
      },

      select: {
        guardianId: true,
        relationship: true,
        isPrimary: true,
      },

      orderBy: {
        guardianId: 'asc',
      },
    });

    const previousRelationships = current.map((item) => ({
      ...item,
    }));

    const existingIds = inputs.flatMap((item) =>
      item.guardianId != null ? [item.guardianId] : [],
    );

    const existingGuardians = existingIds.length
      ? await tx.guardian.findMany({
          where: {
            id: {
              in: existingIds,
            },
          },

          select: {
            id: true,
            isActive: true,
          },
        })
      : [];

    const guardiansById = new Map(existingGuardians.map((guardian) => [guardian.id, guardian]));

    const currentById = new Map(current.map((item) => [item.guardianId, item]));

    for (const id of existingIds) {
      const guardian = guardiansById.get(id);

      if (!guardian) {
        throw new NotFoundException('Uno de los apoderados no existe.');
      }

      if (!guardian.isActive && !currentById.has(id)) {
        throw new ConflictException('No se puede asociar un apoderado inactivo.');
      }
    }

    const desired: typeof current = [];

    for (const item of inputs) {
      let guardianId = item.guardianId;

      if (guardianId == null && item.guardian) {
        const guardian = await this.guardiansService.createInTransaction(tx, item.guardian, userId);

        guardianId = guardian.id;
      }

      if (guardianId == null) {
        throw new BadRequestException('El apoderado no es válido.');
      }

      desired.push({
        guardianId,
        relationship: item.relationship,
        isPrimary: item.isPrimary ?? false,
      });
    }

    desired.sort((a, b) => a.guardianId - b.guardianId);

    if (JSON.stringify(current) === JSON.stringify(desired)) {
      return;
    }

    const desiredIds = new Set(desired.map((item) => item.guardianId));

    const removedIds = current
      .filter((item) => !desiredIds.has(item.guardianId))
      .map((item) => item.guardianId);

    if (removedIds.length > 0) {
      await tx.studentGuardian.deleteMany({
        where: {
          studentId,

          guardianId: {
            in: removedIds,
          },
        },
      });
    }

    const previousPrimary = current.find((item) => item.isPrimary);

    const nextPrimary = desired.find((item) => item.isPrimary);

    if (
      previousPrimary &&
      previousPrimary.guardianId !== nextPrimary?.guardianId &&
      desiredIds.has(previousPrimary.guardianId)
    ) {
      await tx.studentGuardian.update({
        where: {
          studentId_guardianId: {
            studentId,
            guardianId: previousPrimary.guardianId,
          },
        },

        data: {
          isPrimary: false,
        },
      });

      previousPrimary.isPrimary = false;
    }

    const newRelationships: typeof current = [];

    for (const item of desired) {
      const previous = currentById.get(item.guardianId);

      if (!previous) {
        newRelationships.push(item);
        continue;
      }

      if (previous.relationship === item.relationship && previous.isPrimary === item.isPrimary) {
        continue;
      }

      await tx.studentGuardian.update({
        where: {
          studentId_guardianId: {
            studentId,
            guardianId: item.guardianId,
          },
        },

        data: {
          relationship: item.relationship,
          isPrimary: item.isPrimary,
        },
      });
    }

    if (newRelationships.length > 0) {
      await tx.studentGuardian.createMany({
        data: newRelationships.map((item) => ({
          studentId,
          ...item,
        })),
      });
    }

    await this.auditService.log(
      {
        module: 'STUDENTS',
        action: 'UPDATE',
        entity: 'student_guardians',
        entityId: studentId,

        previousData: {
          guardians: previousRelationships,
        },

        newData: {
          guardians: desired,
        },

        description: 'Actualización de relaciones familiares.',
        performedBy: userId,
      },
      tx,
    );
  }
}
