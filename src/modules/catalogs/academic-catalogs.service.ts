import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { getPagination, paginate } from '../../common/utils/pagination.util';

import {
  AreaDto,
  CareerDto,
  CycleTypeDto,
  CatalogQueryDto,
  CareerQueryDto,
} from './dto/academic-catalogs.dto';

const areaSelect = {
  id: true,
  code: true,
  name: true,
  description: true,
  isActive: true,
} satisfies Prisma.AreaSelect;

const careerSelect = {
  id: true,
  areaId: true,
  name: true,
  isActive: true,
  area: {
    select: {
      id: true,
      code: true,
      name: true,
      isActive: true,
    },
  },
} satisfies Prisma.CareerSelect;

const cycleTypeSelect = {
  id: true,
  name: true,
  description: true,
  isActive: true,
} satisfies Prisma.CycleTypeSelect;

@Injectable()
export class AcademicCatalogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  findAreas(dto: CatalogQueryDto) {
    return this.prisma.area.findMany({
      where: {
        isActive: dto.isActive,
      },
      select: areaSelect,
      orderBy: { code: 'asc' },
    });
  }

  async findCareers(dto: CareerQueryDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const search = dto.search?.trim();

    const where: Prisma.CareerWhereInput = {
      areaId: dto.areaId,
      isActive: dto.isActive,

      ...(dto.isActive === true && {
        area: { isActive: true },
      }),

      ...(search && {
        name: {
          contains: search,
          mode: 'insensitive',
        },
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.career.findMany({
        where,
        skip,
        take,
        select: careerSelect,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),

      this.prisma.career.count({ where }),
    ]);

    return paginate(data, total, page, limit);
  }

  findCycleTypes(dto: CatalogQueryDto) {
    return this.prisma.cycleType.findMany({
      where: {
        isActive: dto.isActive,
      },
      select: cycleTypeSelect,
      orderBy: { name: 'asc' },
    });
  }

  async saveArea(dto: AreaDto, userId: string, id?: number) {
    const data = {
      code: dto.code,
      name: dto.name,
      description: dto.description?.trim() || null,
    };

    return this.prisma.$transaction(
      async (tx) => {
        const current =
          id === undefined
            ? null
            : await tx.area.findUnique({
                where: { id },
                select: areaSelect,
              });

        if (id !== undefined && !current) {
          throw new NotFoundException('El área no existe.');
        }

        const saved =
          id === undefined
            ? await tx.area.create({
                data,
                select: areaSelect,
              })
            : await tx.area.update({
                where: { id },
                data,
                select: areaSelect,
              });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: current ? 'UPDATE' : 'CREATE',
            entity: 'areas',
            entityId: saved.id,
            ...(current && { previousData: current }),
            newData: saved,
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

  async saveCareer(dto: CareerDto, userId: string, id?: number) {
    return this.prisma.$transaction(
      async (tx) => {
        const current =
          id === undefined
            ? null
            : await tx.career.findUnique({
                where: { id },
                select: careerSelect,
              });

        if (id !== undefined && !current) {
          throw new NotFoundException('La carrera no existe.');
        }

        const area = await tx.area.findUnique({
          where: { id: dto.areaId },
          select: {
            id: true,
            isActive: true,
          },
        });

        if (!area) {
          throw new NotFoundException('El área no existe.');
        }

        if (!area.isActive && (!current || current.areaId !== dto.areaId)) {
          throw new ConflictException('No se puede asignar una carrera a un área inactiva.');
        }

        if (current && current.areaId !== dto.areaId) {
          const enrollment = await tx.enrollment.findFirst({
            where: { careerId: current.id },
            select: { id: true },
          });

          if (enrollment) {
            throw new ConflictException(
              'No se puede cambiar el área de una carrera con matrículas registradas.',
            );
          }
        }

        const data = {
          name: dto.name,
          areaId: dto.areaId,
        };

        const saved =
          id === undefined
            ? await tx.career.create({
                data,
                select: careerSelect,
              })
            : await tx.career.update({
                where: { id },
                data,
                select: careerSelect,
              });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: current ? 'UPDATE' : 'CREATE',
            entity: 'careers',
            entityId: saved.id,
            ...(current && { previousData: current }),
            newData: saved,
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

  async saveCycleType(dto: CycleTypeDto, userId: string, id?: number) {
    const data = {
      name: dto.name,
      description: dto.description?.trim() || null,
    };

    return this.prisma.$transaction(
      async (tx) => {
        const current =
          id === undefined
            ? null
            : await tx.cycleType.findUnique({
                where: { id },
                select: cycleTypeSelect,
              });

        if (id !== undefined && !current) {
          throw new NotFoundException('El tipo de ciclo no existe.');
        }

        const saved =
          id === undefined
            ? await tx.cycleType.create({
                data,
                select: cycleTypeSelect,
              })
            : await tx.cycleType.update({
                where: { id },
                data,
                select: cycleTypeSelect,
              });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: current ? 'UPDATE' : 'CREATE',
            entity: 'cycle_types',
            entityId: saved.id,
            ...(current && { previousData: current }),
            newData: saved,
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

  async updateAreaStatus(id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.area.findUnique({
          where: { id },
          select: areaSelect,
        });

        if (!current) {
          throw new NotFoundException('El área no existe.');
        }

        if (current.isActive === isActive) {
          return current;
        }

        if (!isActive) {
          const career = await tx.career.findFirst({
            where: {
              areaId: id,
              isActive: true,
            },
            select: { id: true },
          });

          if (career) {
            throw new ConflictException('El área todavía tiene carreras activas.');
          }
        }

        const saved = await tx.area.update({
          where: { id },
          data: { isActive },
          select: areaSelect,
        });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'areas',
            entityId: id,
            previousData: { isActive: current.isActive },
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

  async updateCareerStatus(id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.career.findUnique({
          where: { id },
          select: careerSelect,
        });

        if (!current) {
          throw new NotFoundException('La carrera no existe.');
        }

        if (current.isActive === isActive) {
          return current;
        }

        if (isActive && !current.area.isActive) {
          throw new ConflictException('Primero debes activar el área académica.');
        }

        const saved = await tx.career.update({
          where: { id },
          data: { isActive },
          select: careerSelect,
        });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'careers',
            entityId: id,
            previousData: { isActive: current.isActive },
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

  async updateCycleTypeStatus(id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.cycleType.findUnique({
          where: { id },
          select: cycleTypeSelect,
        });

        if (!current) {
          throw new NotFoundException('El tipo de ciclo no existe.');
        }

        if (current.isActive === isActive) {
          return current;
        }

        const saved = await tx.cycleType.update({
          where: { id },
          data: { isActive },
          select: cycleTypeSelect,
        });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'cycle_types',
            entityId: id,
            previousData: { isActive: current.isActive },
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
