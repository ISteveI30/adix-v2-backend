
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  AcademicPeriodStatus,
  Prisma,
} from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import {
  parseDateOnly,
  formatDateOnly,
} from '../../common/utils/date.util';

import {
  getPagination,
  paginate,
} from '../../common/utils/pagination.util';

import {
  CreateAcademicPeriodDto,
  UpdateAcademicPeriodDto,
  QueryAcademicPeriodsDto,
} from './dto/academic-period.dto';

const periodSelect = {
  id: true,
  code: true,
  name: true,
  year: true,
  startDate: true,
  endDate: true,
  status: true,
  observations: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AcademicPeriodSelect;

const statusTransitions: Record<
  AcademicPeriodStatus,
  AcademicPeriodStatus[]
> = {
  PLANNED: ['ACTIVE'],
  ACTIVE: ['FINISHED'],
  FINISHED: ['CLOSED'],
  CLOSED: [],
};

@Injectable()
export class AcademicPeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(dto: QueryAcademicPeriodsDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const search = dto.search?.trim();

    const where: Prisma.AcademicPeriodWhereInput = {
      ...(dto.status && {
        status: dto.status,
      }),

      ...(dto.year && {
        year: dto.year,
      }),

      ...(search && {
        OR: [
          {
            code: {
              contains: search,
              mode: 'insensitive',
            },
          },
          {
            name: {
              contains: search,
              mode: 'insensitive',
            },
          },
        ],
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.academicPeriod.findMany({
        where,
        skip,
        take,

        select: {
          id: true,
          code: true,
          name: true,
          year: true,
          startDate: true,
          endDate: true,
          status: true,

          _count: {
            select: {
              cycles: true,
            },
          },
        },

        orderBy: [
          { startDate: 'desc' },
          { id: 'desc' },
        ],
      }),

      this.prisma.academicPeriod.count({
        where,
      }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findOptions() {
    return this.prisma.academicPeriod.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        year: true,
        status: true,
      },

      orderBy: [
        { startDate: 'desc' },
        { id: 'desc' },
      ],
    });
  }

  async findOne(id: number) {
    const period =
      await this.prisma.academicPeriod.findUnique({
        where: { id },

        select: {
          ...periodSelect,

          _count: {
            select: {
              cycles: true,
              exams: true,
              interested: true,
            },
          },
        },
      });

    if (!period) {
      throw new NotFoundException(
        'El periodo académico no existe.',
      );
    }

    return period;
  }

  async create(
    dto: CreateAcademicPeriodDto,
    userId: string,
  ) {
    const startDate = parseDateOnly(dto.startDate);
    const endDate = parseDateOnly(dto.endDate);

    this.validatePeriod(
      dto.code,
      dto.year,
      startDate,
      endDate,
    );

    return this.prisma.$transaction(async (tx) => {
      const period = await tx.academicPeriod.create({
        data: {
          code: dto.code,
          name: dto.name,
          year: dto.year,
          startDate,
          endDate,
          observations:
            dto.observations?.trim() || null,
          status: 'PLANNED',
        },

        select: periodSelect,
      });

      await this.auditService.log(
        {
          module: 'ACADEMIC_PERIODS',
          action: 'CREATE',
          entity: 'academic_periods',
          entityId: period.id,

          newData: {
            code: period.code,
            name: period.name,
            year: period.year,
            startDate: formatDateOnly(period.startDate),
            endDate: formatDateOnly(period.endDate),
            status: period.status,
            observations: period.observations,
          },

          description: 'Creación de periodo académico.',
          performedBy: userId,
        },
        tx,
      );

      return period;
    });
  }

  async update(
    id: number,
    dto: UpdateAcademicPeriodDto,
    userId: string,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.academicPeriod.findUnique({
          where: { id },
          select: periodSelect,
        });

        if (!current) {
          throw new NotFoundException(
            'El periodo académico no existe.',
          );
        }

        if (
          current.status === 'FINISHED' ||
          current.status === 'CLOSED'
        ) {
          throw new ConflictException(
            'No se puede editar un periodo finalizado o cerrado.',
          );
        }

        const code = dto.code ?? current.code;
        const name = dto.name ?? current.name;
        const year = dto.year ?? current.year;

        const startDate =
          dto.startDate !== undefined
            ? parseDateOnly(dto.startDate)
            : current.startDate;

        const endDate =
          dto.endDate !== undefined
            ? parseDateOnly(dto.endDate)
            : current.endDate;

        const observations =
          dto.observations !== undefined
            ? dto.observations?.trim() || null
            : current.observations;

        this.validatePeriod(
          code,
          year,
          startDate,
          endDate,
        );

        const previousData = {
          code: current.code,
          name: current.name,
          year: current.year,
          startDate: formatDateOnly(current.startDate),
          endDate: formatDateOnly(current.endDate),
          observations: current.observations,
        };

        const newData = {
          code,
          name,
          year,
          startDate: formatDateOnly(startDate),
          endDate: formatDateOnly(endDate),
          observations,
        };

        if (
          JSON.stringify(previousData) ===
          JSON.stringify(newData)
        ) {
          return current;
        }

        const calendarChanged =
          previousData.year !== newData.year ||
          previousData.startDate !== newData.startDate ||
          previousData.endDate !== newData.endDate;

        if (calendarChanged) {
          const related =
            await tx.academicPeriod.findUniqueOrThrow({
              where: { id },

              select: {
                _count: {
                  select: {
                    cycles: true,
                    exams: true,
                    calendarEvents: true,
                  },
                },
              },
            });

          const { cycles, exams, calendarEvents } =
            related._count;

          if (cycles || exams || calendarEvents) {
            throw new ConflictException(
              'No se pueden modificar las fechas de un periodo con actividades académicas registradas.',
            );
          }
        }

        const updated = await tx.academicPeriod.update({
          where: { id },

          data: {
            code,
            name,
            year,
            startDate,
            endDate,
            observations,
          },

          select: periodSelect,
        });

        await this.auditService.log(
          {
            module: 'ACADEMIC_PERIODS',
            action: 'UPDATE',
            entity: 'academic_periods',
            entityId: id,
            previousData,
            newData,
            description: 'Edición de periodo académico.',
            performedBy: userId,
          },
          tx,
        );

        return updated;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async updateStatus(
    id: number,
    status: AcademicPeriodStatus,
    userId: string,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.academicPeriod.findUnique({
          where: { id },
          select: periodSelect,
        });

        if (!current) {
          throw new NotFoundException(
            'El periodo académico no existe.',
          );
        }

        if (current.status === status) {
          return current;
        }

        if (
          !statusTransitions[current.status].includes(status)
        ) {
          throw new ConflictException(
            'El cambio de estado solicitado no está permitido.',
          );
        }

        if (
          status === 'FINISHED' ||
          status === 'CLOSED'
        ) {
          const pendingCycle = await tx.cycle.findFirst({
            where: {
              academicPeriodId: id,

              status: {
                in: ['PLANNED', 'ACTIVE'],
              },
            },

            select: {
              id: true,
            },
          });

          if (pendingCycle) {
            throw new ConflictException(
              'El periodo todavía tiene ciclos planificados o activos.',
            );
          }
        }

        const updated = await tx.academicPeriod.update({
          where: { id },
          data: { status },
          select: periodSelect,
        });

        await this.auditService.log(
          {
            module: 'ACADEMIC_PERIODS',

            action:
              status === 'CLOSED'
                ? 'CLOSE'
                : 'UPDATE',

            entity: 'academic_periods',
            entityId: id,

            previousData: {
              status: current.status,
            },

            newData: {
              status: updated.status,
            },

            description: 'Cambio de estado del periodo.',
            performedBy: userId,
          },
          tx,
        );

        return updated;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  private validatePeriod(
    code: string,
    year: number,
    startDate: Date,
    endDate: Date,
  ): void {
    if (!code.startsWith(`${year}-`)) {
      throw new BadRequestException(
        'El código debe corresponder al año del periodo.',
      );
    }

    if (startDate.getUTCFullYear() !== year) {
      throw new BadRequestException(
        'La fecha de inicio debe corresponder al año del periodo.',
      );
    }

    if (endDate < startDate) {
      throw new BadRequestException(
        'La fecha de fin no puede ser anterior al inicio.',
      );
    }
  }
}
