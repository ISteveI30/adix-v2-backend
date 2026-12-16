import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { UpdateGroupSchedulesDto } from './dto/group-schedule.dto';

import {
  formatAttendanceTime,
  parseAttendanceTime,
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
} from './attendance-time.util';

const scheduleSelect = {
  dayOfWeek: true,
  earlyEntryTime: true,
  entryTime: true,
  exitTime: true,
  toleranceMinutes: true,
} satisfies Prisma.CycleGroupScheduleSelect;

const groupSelect = {
  id: true,
  name: true,
  isActive: true,
  earlyEntryTime: true,
  entryTime: true,
  exitTime: true,
  toleranceMinutes: true,

  cycle: {
    select: {
      id: true,
      name: true,
      attendanceDays: true,
      status: true,

      academicPeriod: {
        select: {
          status: true,
        },
      },
    },
  },

  shift: {
    select: {
      id: true,
      name: true,
      earlyEntryTime: true,
      startTime: true,
      endTime: true,
      toleranceMinutes: true,
      isActive: true,
    },
  },

  schedules: {
    select: scheduleSelect,

    orderBy: {
      dayOfWeek: 'asc',
    },
  },
} satisfies Prisma.CycleGroupSelect;

type ScheduleRecord = Prisma.CycleGroupScheduleGetPayload<{
  select: typeof scheduleSelect;
}>;

@Injectable()
export class AttendanceSchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async findAll(groupId: number) {
    const group = await this.prisma.cycleGroup.findUnique({
      where: {
        id: groupId,
      },

      select: groupSelect,
    });

    if (!group) {
      throw new NotFoundException('El grupo no existe.');
    }

    const defaultSchedule = resolveAttendanceSchedule(null, group, group.shift);

    return {
      groupId: group.id,
      groupName: group.name,
      isActive: group.isActive,

      cycle: {
        id: group.cycle.id,
        name: group.cycle.name,
        status: group.cycle.status,
        attendanceDays: group.cycle.attendanceDays,
      },

      shift: group.shift
        ? {
            id: group.shift.id,
            name: group.shift.name,
            isActive: group.shift.isActive,
          }
        : null,

      defaultSchedule: this.serializeSchedule(defaultSchedule),

      schedules: group.schedules.map((schedule) => this.serializeOverride(schedule)),

      effectiveSchedules: Array.from({ length: 7 }, (_, index) => {
        const dayOfWeek = index + 1;

        const specific =
          group.schedules.find((schedule) => schedule.dayOfWeek === dayOfWeek) ?? null;

        const effective = resolveAttendanceSchedule(specific, group, group.shift);

        const requiresAttendance = group.cycle.attendanceDays.includes(dayOfWeek);

        let isConfigured = true;
        let configurationError: string | null = null;

        try {
          validateAttendanceSchedule(effective);
        } catch (error) {
          if (!(error instanceof BadRequestException)) {
            throw error;
          }

          isConfigured = false;
          configurationError = error.message;
        }

        return {
          dayOfWeek,
          requiresAttendance,
          hasOverride: specific !== null,
          isConfigured,
          configurationError,

          ...this.serializeSchedule(effective),
        };
      }),
    };
  }

  async update(groupId: number, dto: UpdateGroupSchedulesDto, userId: string) {
    const days = dto.schedules.map((schedule) => schedule.dayOfWeek);

    if (new Set(days).size !== days.length) {
      throw new BadRequestException('No puedes configurar dos horarios para el mismo día.');
    }

    const schedules = dto.schedules.map((schedule) => ({
      cycleGroupId: groupId,

      dayOfWeek: schedule.dayOfWeek,

      earlyEntryTime: schedule.earlyEntryTime ? parseAttendanceTime(schedule.earlyEntryTime) : null,

      entryTime: parseAttendanceTime(schedule.entryTime),

      exitTime: parseAttendanceTime(schedule.exitTime),

      toleranceMinutes: schedule.toleranceMinutes ?? null,
    }));

    try {
      await this.prisma.$transaction(
        async (tx) => {
          const group = await tx.cycleGroup.findUnique({
            where: {
              id: groupId,
            },

            select: groupSelect,
          });

          if (!group) {
            throw new NotFoundException('El grupo no existe.');
          }

          if (!group.isActive) {
            throw new ConflictException('El grupo está inactivo.');
          }

          if (!['ACTIVE', 'PLANNED'].includes(group.cycle.status)) {
            throw new ConflictException('No se pueden modificar los horarios de este ciclo.');
          }

          if (!['ACTIVE', 'PLANNED'].includes(group.cycle.academicPeriod.status)) {
            throw new ConflictException('No se pueden modificar los horarios de este periodo.');
          }

          for (const schedule of schedules) {
            const effective = resolveAttendanceSchedule(schedule, group, group.shift);

            try {
              validateAttendanceSchedule(effective);
            } catch (error) {
              if (!(error instanceof BadRequestException)) {
                throw error;
              }

              throw new BadRequestException(`Día ${schedule.dayOfWeek}: ${error.message}`);
            }
          }

          await tx.cycleGroupSchedule.deleteMany({
            where: {
              cycleGroupId: groupId,
            },
          });

          if (schedules.length > 0) {
            await tx.cycleGroupSchedule.createMany({
              data: schedules,
            });
          }

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: 'UPDATE',
              entity: 'CycleGroupSchedule',
              entityId: groupId,

              previousData: {
                schedules: group.schedules.map((schedule) => this.serializeOverride(schedule)),
              },

              newData: {
                schedules: schedules.map((schedule) => this.serializeOverride(schedule)),
              },

              description: 'Actualización de horarios particulares del grupo.',

              performedBy: userId,
            },
            tx,
          );
        },

        {
          isolationLevel: 'Serializable',
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.code === 'P2002')
      ) {
        throw new ConflictException(
          'Los horarios cambiaron durante la operación. Vuelve a consultarlos.',
        );
      }

      throw error;
    }

    return this.findAll(groupId);
  }

  private serializeSchedule(schedule: ReturnType<typeof resolveAttendanceSchedule>) {
    return {
      earlyEntryTime: formatAttendanceTime(schedule.earlyEntryTime),

      entryTime: formatAttendanceTime(schedule.entryTime),

      exitTime: formatAttendanceTime(schedule.exitTime),

      toleranceMinutes: schedule.toleranceMinutes,
    };
  }

  private serializeOverride(schedule: ScheduleRecord) {
    return {
      dayOfWeek: schedule.dayOfWeek,

      earlyEntryTime: formatAttendanceTime(schedule.earlyEntryTime),

      entryTime: formatAttendanceTime(schedule.entryTime),

      exitTime: formatAttendanceTime(schedule.exitTime),

      toleranceMinutes: schedule.toleranceMinutes,
    };
  }
}
