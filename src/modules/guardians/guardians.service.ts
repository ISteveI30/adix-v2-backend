import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { getPagination, paginate } from '../../common/utils/pagination.util';

import { GuardianDto, QueryGuardiansDto } from './dto/guardian.dto';

const guardianSelect = {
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
} satisfies Prisma.GuardianSelect;

function guardianData(dto: GuardianDto) {
  return {
    firstNames: dto.firstNames.trim(),
    lastNames: dto.lastNames.trim(),
    dni: dto.dni?.trim() || null,
    phone: dto.phone?.trim() || null,
    alternativePhone: dto.alternativePhone?.trim() || null,
    email: dto.email?.trim().toLowerCase() || null,
    address: dto.address?.trim() || null,
    observations: dto.observations?.trim() || null,
  };
}

@Injectable()
export class GuardiansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(dto: QueryGuardiansDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const terms = dto.search?.trim().split(/\s+/).filter(Boolean);

    const where: Prisma.GuardianWhereInput = {
      isActive: dto.isActive,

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
              dni: { contains: term },
            },
            {
              phone: { contains: term },
            },
            {
              alternativePhone: { contains: term },
            },
          ],
        })),
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.guardian.findMany({
        where,
        skip,
        take,
        select: {
          id: true,
          firstNames: true,
          lastNames: true,
          dni: true,
          phone: true,
          alternativePhone: true,
          isActive: true,

          _count: {
            select: {
              students: true,
            },
          },
        },

        orderBy: [{ lastNames: 'asc' }, { firstNames: 'asc' }, { id: 'asc' }],
      }),

      this.prisma.guardian.count({ where }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findOne(id: number) {
    const guardian = await this.prisma.guardian.findUnique({
      where: { id },
      select: {
        ...guardianSelect,
        _count: {
          select: {
            students: true,
          },
        },
      },
    });

    if (!guardian) {
      throw new NotFoundException('El apoderado no existe.');
    }

    return guardian;
  }

  async create(dto: GuardianDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      return this.createInTransaction(tx, dto, userId);
    });
  }

  async createInTransaction(tx: Prisma.TransactionClient, dto: GuardianDto, userId: string) {
    const data = guardianData(dto);

    if (data.dni) {
      const existing = await tx.guardian.findUnique({
        where: { dni: data.dni },
        select: { id: true },
      });

      if (existing) {
        throw new ConflictException(
          'Ya existe un apoderado con este DNI. Busca y selecciona el registro existente.',
        );
      }
    }

    const guardian = await tx.guardian.create({
      data,
      select: guardianSelect,
    });

    await this.auditService.log(
      {
        module: 'GUARDIANS',
        action: 'CREATE',
        entity: 'guardians',
        entityId: guardian.id,
        description: 'Registro de apoderado.',
        performedBy: userId,
      },
      tx,
    );

    return guardian;
  }

  async update(id: number, dto: GuardianDto, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.guardian.findUnique({
          where: { id },
          select: guardianSelect,
        });

        if (!current) {
          throw new NotFoundException('El apoderado no existe.');
        }

        const data = guardianData(dto);

        if (data.dni && data.dni !== current.dni) {
          const existing = await tx.guardian.findUnique({
            where: { dni: data.dni },
            select: { id: true },
          });

          if (existing && existing.id !== id) {
            throw new ConflictException('El DNI pertenece a otro apoderado.');
          }
        }

        const changedFields = (Object.keys(data) as (keyof typeof data)[]).filter(
          (key) => data[key] !== current[key],
        );

        if (changedFields.length === 0) {
          return current;
        }

        const saved = await tx.guardian.update({
          where: { id },
          data,
          select: guardianSelect,
        });

        await this.auditService.log(
          {
            module: 'GUARDIANS',
            action: 'UPDATE',
            entity: 'guardians',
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
        const current = await tx.guardian.findUnique({
          where: { id },
          select: guardianSelect,
        });

        if (!current) {
          throw new NotFoundException('El apoderado no existe.');
        }

        if (current.isActive === isActive) {
          return current;
        }

        if (!isActive) {
          const relationship = await tx.studentGuardian.findFirst({
            where: {
              guardianId: id,
              student: {
                isActive: true,
              },
            },
            select: { id: true },
          });

          if (relationship) {
            throw new ConflictException('El apoderado está asociado a estudiantes activos.');
          }
        }

        const saved = await tx.guardian.update({
          where: { id },
          data: { isActive },
          select: guardianSelect,
        });

        await this.auditService.log(
          {
            module: 'GUARDIANS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'guardians',
            entityId: id,
            previousData: {
              isActive: current.isActive,
            },
            newData: { isActive },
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
}
