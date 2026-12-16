import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { formatDateOnly, parseDateOnly } from '../../common/utils/date.util';

import { validateCalendarEventType } from './academic-calendar.util';

import {
  SaveCalendarEventDto,
  CalendarEventStatusDto,
  QueryCalendarEventsDto,
} from './dto/academic-calendar.dto';

const calendarSelect = {
  id: true,
  academicPeriodId: true,
  cycleId: true,

  eventDate: true,
  eventType: true,
  title: true,
  description: true,
  requiresAttendance: true,
  isActive: true,

  createdAt: true,
  updatedAt: true,

  academicPeriod: {
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
    },
  },

  cycle: {
    select: {
      id: true,
      name: true,
      status: true,
    },
  },
} satisfies Prisma.AcademicCalendarSelect;

type CalendarRecord = Prisma.AcademicCalendarGetPayload<{
  select: typeof calendarSelect;
}>;

type CalendarScope = {
  academicPeriodId: number;
  cycleId: number | null;
  eventDate: Date;
};

@Injectable()
export class AcademicCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async findAll(dto: QueryCalendarEventsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const where: Prisma.AcademicCalendarWhereInput = {};

    if (dto.academicPeriodId) {
      where.academicPeriodId = dto.academicPeriodId;
    }

    if (dto.cycleId) {
      where.OR = [{ cycleId: null }, { cycleId: dto.cycleId }];

      const cycle = await this.prisma.cycle.findUnique({
        where: {
          id: dto.cycleId,
        },

        select: {
          academicPeriodId: true,
        },
      });

      if (!cycle) {
        throw new NotFoundException('El ciclo no existe.');
      }

      if (dto.academicPeriodId && dto.academicPeriodId !== cycle.academicPeriodId) {
        throw new BadRequestException('El ciclo no pertenece al periodo seleccionado.');
      }

      where.academicPeriodId = cycle.academicPeriodId;
    }

    if (dto.eventType) {
      where.eventType = dto.eventType;
    }

    const status = dto.status ?? 'ACTIVE';

    if (status === 'ACTIVE') {
      where.isActive = true;
    }

    if (status === 'ARCHIVED') {
      where.isActive = false;
    }

    const dateFrom = dto.dateFrom ? parseDateOnly(dto.dateFrom) : undefined;

    const dateTo = dto.dateTo ? parseDateOnly(dto.dateTo) : undefined;

    if (dateFrom && dateTo && dateFrom > dateTo) {
      throw new BadRequestException('La fecha inicial no puede ser posterior a la fecha final.');
    }

    if (dateFrom || dateTo) {
      where.eventDate = {
        gte: dateFrom,
        lte: dateTo,
      };
    }

    if (dto.search?.trim()) {
      const terms = dto.search.trim().split(/\s+/);

      where.AND = terms.map((term) => ({
        OR: [
          {
            title: {
              contains: term,
              mode: 'insensitive',
            },
          },
          {
            description: {
              contains: term,
              mode: 'insensitive',
            },
          },
        ],
      }));
    }

    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.academicCalendar.findMany({
          where,

          select: calendarSelect,

          orderBy: [{ eventDate: 'asc' }, { id: 'asc' }],

          skip: (page - 1) * limit,
          take: limit,
        }),

        this.prisma.academicCalendar.count({
          where,
        }),
      ],

      {
        isolationLevel: 'RepeatableRead',
      },
    );

    const totalPages = Math.ceil(total / limit);

    return {
      data: rows.map((row) => this.serialize(row)),

      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  async findOne(id: number) {
    const event = await this.prisma.academicCalendar.findUnique({
      where: { id },
      select: calendarSelect,
    });

    if (!event) {
      throw new NotFoundException('El evento del calendario no existe.');
    }

    return this.serialize(event);
  }

  async create(dto: SaveCalendarEventDto, userId: string) {
    const data = this.normalize(dto);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.validateScope(tx, data);

          await this.validateDuplicate(tx, data);

          await this.validateNoAffectedRecords(tx, data);

          const saved = await tx.academicCalendar.create({
            data: {
              ...data,
              isActive: true,
            },

            select: calendarSelect,
          });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: 'CREATE',
              entity: 'AcademicCalendar',
              entityId: saved.id,

              newData: this.snapshot(saved),

              description: `Creación de evento académico: ${saved.title}.`,

              performedBy: userId,
            },
            tx,
          );

          return this.serialize(saved);
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (error) {
      this.handleTransactionError(error);
    }
  }

  async update(id: number, dto: SaveCalendarEventDto, userId: string) {
    const data = this.normalize(dto);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.academicCalendar.findUnique({
            where: { id },
            select: calendarSelect,
          });

          if (!current) {
            throw new NotFoundException('El evento del calendario no existe.');
          }

          const scopeChanged =
            current.academicPeriodId !== data.academicPeriodId ||
            current.cycleId !== data.cycleId ||
            current.eventDate.getTime() !== data.eventDate.getTime();

          const attendanceChanged = current.requiresAttendance !== data.requiresAttendance;

          const effectiveChange = scopeChanged || attendanceChanged;

          const descriptionChanged =
            current.eventType !== data.eventType ||
            current.title !== data.title ||
            current.description !== data.description;

          if (!effectiveChange && !descriptionChanged) {
            return this.serialize(current);
          }

          if (effectiveChange) {
            await this.validateScope(tx, current);
            await this.validateScope(tx, data);
          }

          if (current.isActive && effectiveChange) {
            await this.validateDuplicate(tx, data, id);

            await this.validateNoAffectedRecords(tx, current);

            if (scopeChanged) {
              await this.validateNoAffectedRecords(tx, data);
            }
          }

          const saved = await tx.academicCalendar.update({
            where: { id },

            data,

            select: calendarSelect,
          });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: 'UPDATE',
              entity: 'AcademicCalendar',
              entityId: id,

              previousData: this.snapshot(current),
              newData: this.snapshot(saved),

              description: `Actualización de evento académico: ${saved.title}.`,

              performedBy: userId,
            },
            tx,
          );

          return this.serialize(saved);
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (error) {
      this.handleTransactionError(error);
    }
  }

  async updateStatus(id: number, dto: CalendarEventStatusDto, userId: string) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.academicCalendar.findUnique({
            where: { id },
            select: calendarSelect,
          });

          if (!current) {
            throw new NotFoundException('El evento del calendario no existe.');
          }

          if (current.isActive === dto.isActive) {
            return this.serialize(current);
          }

          await this.validateScope(tx, current);

          if (dto.isActive) {
            validateCalendarEventType(current.eventType, current.requiresAttendance);

            await this.validateDuplicate(tx, current, id);
          }

          await this.validateNoAffectedRecords(tx, current);

          const saved = await tx.academicCalendar.update({
            where: { id },

            data: {
              isActive: dto.isActive,
            },

            select: calendarSelect,
          });

          await this.audit.log(
            {
              module: 'ATTENDANCE',

              action: dto.isActive ? 'RESTORE' : 'ARCHIVE',

              entity: 'AcademicCalendar',
              entityId: id,

              previousData: this.snapshot(current),
              newData: this.snapshot(saved),

              description: dto.isActive
                ? `Restauración de evento académico: ${saved.title}.`
                : `Archivo de evento académico: ${saved.title}.`,

              performedBy: userId,
            },
            tx,
          );

          return this.serialize(saved);
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (error) {
      this.handleTransactionError(error);
    }
  }

  private normalize(dto: SaveCalendarEventDto) {
    validateCalendarEventType(dto.eventType, dto.requiresAttendance);

    const title = dto.title.trim();

    if (title.length < 3 || title.length > 150) {
      throw new BadRequestException('El título del evento no es válido.');
    }

    return {
      academicPeriodId: dto.academicPeriodId,
      cycleId: dto.cycleId ?? null,

      eventDate: parseDateOnly(dto.eventDate),
      eventType: dto.eventType,

      title,
      description: dto.description?.trim() || null,
      requiresAttendance: dto.requiresAttendance,
    };
  }

  private async validateScope(tx: Prisma.TransactionClient, scope: CalendarScope) {
    const period = await tx.academicPeriod.findUnique({
      where: {
        id: scope.academicPeriodId,
      },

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

    if (!['PLANNED', 'ACTIVE'].includes(period.status)) {
      throw new ConflictException(
        'No se puede modificar el calendario de un periodo finalizado o cerrado.',
      );
    }

    if (scope.eventDate < period.startDate || scope.eventDate > period.endDate) {
      throw new BadRequestException('La fecha del evento está fuera del periodo académico.');
    }

    if (scope.cycleId === null) {
      return;
    }

    const cycle = await tx.cycle.findUnique({
      where: {
        id: scope.cycleId,
      },

      select: {
        academicPeriodId: true,
        status: true,
        startDate: true,
        endDate: true,
      },
    });

    if (!cycle) {
      throw new NotFoundException('El ciclo académico no existe.');
    }

    if (cycle.academicPeriodId !== scope.academicPeriodId) {
      throw new BadRequestException('El ciclo no pertenece al periodo seleccionado.');
    }

    if (!['PLANNED', 'ACTIVE'].includes(cycle.status)) {
      throw new ConflictException('El ciclo académico no permite modificaciones del calendario.');
    }

    if (scope.eventDate < cycle.startDate || scope.eventDate > cycle.endDate) {
      throw new BadRequestException('La fecha del evento está fuera de las fechas del ciclo.');
    }
  }

  private async validateDuplicate(
    tx: Prisma.TransactionClient,
    scope: CalendarScope,
    excludedId?: number,
  ) {
    const duplicate = await tx.academicCalendar.findFirst({
      where: {
        academicPeriodId: scope.academicPeriodId,
        cycleId: scope.cycleId,
        eventDate: scope.eventDate,
        isActive: true,

        ...(excludedId !== undefined
          ? {
              id: {
                not: excludedId,
              },
            }
          : {}),
      },

      select: {
        id: true,
        title: true,
      },
    });

    if (duplicate) {
      throw new ConflictException(
        `Ya existe un evento activo para esta fecha y ámbito: ${duplicate.title}.`,
      );
    }
  }

  private async validateNoAffectedRecords(tx: Prisma.TransactionClient, scope: CalendarScope) {
    const cycleFilter: Prisma.CycleWhereInput = {
      academicPeriodId: scope.academicPeriodId,

      ...(scope.cycleId !== null
        ? {
            id: scope.cycleId,
          }
        : {}),
    };

    const attendance = await tx.attendance.findFirst({
      where: {
        attendanceDate: scope.eventDate,

        enrollment: {
          cycle: cycleFilter,
        },
      },

      select: {
        id: true,
      },
    });

    if (attendance) {
      throw new ConflictException(
        'La fecha ya tiene asistencias registradas. No se puede modificar su calendario académico.',
      );
    }

    const recovery = await tx.attendanceRecovery.findFirst({
      where: {
        recoveryDate: scope.eventDate,

        status: {
          in: ['PLANNED', 'COMPLETED'],
        },

        cycle: cycleFilter,
      },

      select: {
        id: true,
      },
    });

    if (recovery) {
      throw new ConflictException(
        'La fecha tiene recuperaciones programadas o completadas. Revisa las recuperaciones antes de modificar el calendario.',
      );
    }
  }

  private snapshot(event: CalendarRecord) {
    return {
      academicPeriodId: event.academicPeriodId,
      cycleId: event.cycleId,

      eventDate: formatDateOnly(event.eventDate),
      eventType: event.eventType,

      title: event.title,
      description: event.description,

      requiresAttendance: event.requiresAttendance,

      isActive: event.isActive,
    };
  }

  private serialize(event: CalendarRecord) {
    return {
      id: event.id,

      ...this.snapshot(event),

      academicPeriod: event.academicPeriod,
      cycle: event.cycle,

      createdAt: event.createdAt.toISOString(),
      updatedAt: event.updatedAt.toISOString(),
    };
  }

  private handleTransactionError(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === 'P2034' || error.code === 'P2002')
    ) {
      throw new ConflictException(
        'El calendario académico cambió durante la operación. Actualiza la información y vuelve a intentarlo.',
      );
    }

    throw error;
  }
}
