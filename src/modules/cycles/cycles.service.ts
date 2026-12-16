import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { CycleStatus, Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { parseDateOnly, formatDateOnly } from '../../common/utils/date.util';

import { getPagination, paginate } from '../../common/utils/pagination.util';

import { CreateCycleDto, CycleDto, QueryCyclesDto } from './dto/cycle.dto';

const cycleSelect = {
  id: true,
  academicPeriodId: true,
  cycleTypeId: true,
  name: true,
  startDate: true,
  endDate: true,
  status: true,
  attendanceDays: true,
  observations: true,

  cycleType: {
    select: {
      id: true,
      name: true,
      isActive: true,
    },
  },

  academicPeriod: {
    select: {
      id: true,
      code: true,
      status: true,
    },
  },

  _count: {
    select: {
      groups: true,
      enrollments: true,
    },
  },
} satisfies Prisma.CycleSelect;

type CycleRecord = Prisma.CycleGetPayload<{
  select: typeof cycleSelect;
}>;

const statusTransitions: Record<CycleStatus, CycleStatus[]> = {
  PLANNED: ['ACTIVE', 'CANCELLED'],
  ACTIVE: ['FINISHED', 'CANCELLED'],
  FINISHED: [],
  CANCELLED: [],
};

function cycleSnapshot(cycle: CycleRecord) {
  return {
    academicPeriodId: cycle.academicPeriodId,
    cycleTypeId: cycle.cycleTypeId,
    name: cycle.name,
    startDate: formatDateOnly(cycle.startDate),
    endDate: formatDateOnly(cycle.endDate),
    status: cycle.status,
    attendanceDays: cycle.attendanceDays,
    observations: cycle.observations,
  };
}

@Injectable()
export class CyclesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(dto: QueryCyclesDto) {
    const { page, limit, skip, take } = getPagination(dto);

    const search = dto.search?.trim();

    const where: Prisma.CycleWhereInput = {
      academicPeriodId: dto.academicPeriodId,
      cycleTypeId: dto.cycleTypeId,
      status: dto.status,

      ...(search && {
        name: {
          contains: search,
          mode: 'insensitive',
        },
      }),
    };

    const [data, total] = await Promise.all([
      this.prisma.cycle.findMany({
        where,
        skip,
        take,

        select: {
          id: true,
          academicPeriodId: true,
          cycleTypeId: true,
          name: true,
          startDate: true,
          endDate: true,
          status: true,

          cycleType: {
            select: {
              id: true,
              name: true,
            },
          },

          _count: {
            select: {
              groups: true,
            },
          },
        },

        orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
      }),

      this.prisma.cycle.count({ where }),
    ]);

    return paginate(data, total, page, limit);
  }

  async findOne(id: number) {
    const cycle = await this.prisma.cycle.findUnique({
      where: { id },
      select: cycleSelect,
    });

    if (!cycle) {
      throw new NotFoundException('El ciclo no existe.');
    }

    return cycle;
  }

  async create(dto: CreateCycleDto, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const period = await tx.academicPeriod.findUnique({
          where: { id: dto.academicPeriodId },

          select: {
            id: true,
            status: true,
            startDate: true,
            endDate: true,
          },
        });

        if (!period) {
          throw new NotFoundException('El periodo académico no existe.');
        }

        this.validatePeriodStatus(period.status);

        const cycleType = await tx.cycleType.findUnique({
          where: { id: dto.cycleTypeId },
          select: {
            id: true,
            isActive: true,
          },
        });

        if (!cycleType) {
          throw new NotFoundException('El tipo de ciclo no existe.');
        }

        if (!cycleType.isActive) {
          throw new ConflictException('El tipo de ciclo está inactivo.');
        }

        const startDate = parseDateOnly(dto.startDate);
        const endDate = parseDateOnly(dto.endDate);

        this.validateDates(startDate, endDate, period);

        const saved = await tx.cycle.create({
          data: {
            academicPeriodId: dto.academicPeriodId,
            cycleTypeId: dto.cycleTypeId,
            name: dto.name,
            startDate,
            endDate,
            attendanceDays: [...dto.attendanceDays].sort((a, b) => a - b),
            observations: dto.observations?.trim() || null,
            status: 'PLANNED',
          },

          select: cycleSelect,
        });

        await this.auditService.log(
          {
            module: 'CYCLES',
            action: 'CREATE',
            entity: 'cycles',
            entityId: saved.id,
            newData: cycleSnapshot(saved),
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

  async update(id: number, dto: CycleDto, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.cycle.findUnique({
          where: { id },
          select: cycleSelect,
        });

        if (!current) {
          throw new NotFoundException('El ciclo no existe.');
        }

        this.validatePeriodStatus(current.academicPeriod.status);

        if (current.status === 'FINISHED' || current.status === 'CANCELLED') {
          throw new ConflictException('No se puede editar un ciclo finalizado o cancelado.');
        }

        const period = await tx.academicPeriod.findUniqueOrThrow({
          where: { id: current.academicPeriodId },
          select: {
            startDate: true,
            endDate: true,
          },
        });

        const startDate = parseDateOnly(dto.startDate);
        const endDate = parseDateOnly(dto.endDate);

        this.validateDates(startDate, endDate, period);

        if (dto.cycleTypeId !== current.cycleTypeId) {
          const cycleType = await tx.cycleType.findUnique({
            where: { id: dto.cycleTypeId },
            select: { isActive: true },
          });

          if (!cycleType) {
            throw new NotFoundException('El tipo de ciclo no existe.');
          }

          if (!cycleType.isActive) {
            throw new ConflictException('El tipo de ciclo está inactivo.');
          }
        }

        const data = {
          cycleTypeId: dto.cycleTypeId,
          name: dto.name,
          startDate,
          endDate,
          attendanceDays: [...dto.attendanceDays].sort((a, b) => a - b),
          observations: dto.observations?.trim() || null,
        };

        const previousData = cycleSnapshot(current);

        const newData = {
          ...previousData,
          ...data,
          startDate: formatDateOnly(startDate),
          endDate: formatDateOnly(endDate),
        };

        if (JSON.stringify(previousData) === JSON.stringify(newData)) {
          return current;
        }

        const datesChanged =
          current.startDate.getTime() !== startDate.getTime() ||
          current.endDate.getTime() !== endDate.getTime();

        const typeChanged = current.cycleTypeId !== dto.cycleTypeId;

        const daysChanged =
          JSON.stringify(current.attendanceDays) !== JSON.stringify(data.attendanceDays);

        if (datesChanged || typeChanged || daysChanged) {
          const [exam, calendarEvent] = await Promise.all([
            tx.examCycle.findFirst({
              where: { cycleId: id },
              select: { id: true },
            }),

            tx.academicCalendar.findFirst({
              where: { cycleId: id },
              select: { id: true },
            }),
          ]);

          if (current._count.enrollments > 0 || exam || calendarEvent) {
            throw new ConflictException(
              'El ciclo tiene actividades registradas. No se pueden modificar sus fechas, tipo o días de asistencia.',
            );
          }
        }

        const saved = await tx.cycle.update({
          where: { id },
          data,
          select: cycleSelect,
        });

        await this.auditService.log(
          {
            module: 'CYCLES',
            action: 'UPDATE',
            entity: 'cycles',
            entityId: id,
            previousData,
            newData: cycleSnapshot(saved),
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

  async updateStatus(id: number, status: CycleStatus, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.cycle.findUnique({
          where: { id },
          select: cycleSelect,
        });

        if (!current) {
          throw new NotFoundException('El ciclo no existe.');
        }

        if (current.status === status) {
          return current;
        }

        this.validatePeriodStatus(current.academicPeriod.status);

        if (!statusTransitions[current.status].includes(status)) {
          throw new ConflictException('El cambio de estado no está permitido.');
        }

        if (status === 'ACTIVE') {
          if (current.academicPeriod.status !== 'ACTIVE') {
            throw new ConflictException('Primero debes activar el periodo académico.');
          }

          if (!current.cycleType.isActive) {
            throw new ConflictException('El tipo de ciclo está inactivo.');
          }
        }

        if (status === 'CANCELLED') {
          if (current._count.enrollments > 0) {
            throw new ConflictException(
              'No se puede cancelar un ciclo con matrículas registradas.',
            );
          }

          const [exam, calendarEvent] = await Promise.all([
            tx.examCycle.findFirst({
              where: { cycleId: id },
              select: { id: true },
            }),

            tx.academicCalendar.findFirst({
              where: { cycleId: id },
              select: { id: true },
            }),
          ]);

          if (exam || calendarEvent) {
            throw new ConflictException('El ciclo tiene evaluaciones o eventos registrados.');
          }
        }

        if (status === 'FINISHED') {
          const activeEnrollment = await tx.enrollment.findFirst({
            where: {
              cycleId: id,
              status: 'ACTIVE',
            },
            select: { id: true },
          });

          if (activeEnrollment) {
            throw new ConflictException('El ciclo todavía tiene matrículas activas.');
          }
        }

        const saved = await tx.cycle.update({
          where: { id },
          data: { status },
          select: cycleSelect,
        });

        await this.auditService.log(
          {
            module: 'CYCLES',
            action: status === 'CANCELLED' ? 'CANCEL' : 'UPDATE',
            entity: 'cycles',
            entityId: id,
            previousData: { status: current.status },
            newData: { status },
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

  private validatePeriodStatus(status: string) {
    if (status !== 'PLANNED' && status !== 'ACTIVE') {
      throw new ConflictException('El periodo académico no permite modificaciones.');
    }
  }

  private validateDates(
    startDate: Date,
    endDate: Date,
    period: {
      startDate: Date;
      endDate: Date;
    },
  ) {
    if (endDate < startDate) {
      throw new BadRequestException('La fecha de fin no puede ser anterior al inicio.');
    }

    if (startDate < period.startDate || endDate > period.endDate) {
      throw new BadRequestException(
        'Las fechas del ciclo deben estar dentro del periodo académico.',
      );
    }
  }
}
