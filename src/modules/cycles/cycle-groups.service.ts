import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import {
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
} from '../attendance/attendance-time.util';

import { CycleGroupDto } from './dto/cycle-group.dto';

const groupSelect = {
  id: true,
  cycleId: true,
  name: true,
  areaId: true,
  shiftId: true,
  classroomId: true,
  modality: true,
  earlyEntryTime: true,
  entryTime: true,
  exitTime: true,
  toleranceMinutes: true,
  observations: true,
  isActive: true,

  area: {
    select: {
      id: true,
      code: true,
      name: true,
      isActive: true,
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

  classroom: {
    select: {
      id: true,
      code: true,
      name: true,
      capacity: true,
      isActive: true,
    },
  },
} satisfies Prisma.CycleGroupSelect;

type GroupRecord = Prisma.CycleGroupGetPayload<{
  select: typeof groupSelect;
}>;

function parseTime(value?: string | null) {
  return value ? new Date(`1970-01-01T${value}:00.000Z`) : null;
}

function formatTime(value?: Date | null) {
  return value?.toISOString().slice(11, 16) ?? null;
}

function groupSnapshot(group: GroupRecord) {
  return {
    cycleId: group.cycleId,
    name: group.name,
    areaId: group.areaId,
    shiftId: group.shiftId,
    classroomId: group.classroomId,
    modality: group.modality,
    earlyEntryTime: formatTime(group.earlyEntryTime),
    entryTime: formatTime(group.entryTime),
    exitTime: formatTime(group.exitTime),
    toleranceMinutes: group.toleranceMinutes,
    observations: group.observations,
    isActive: group.isActive,
  };
}

function formatGroup(group: GroupRecord) {
  const effective = resolveAttendanceSchedule(null, group, group.shift);

  return {
    ...group,
    earlyEntryTime: formatTime(group.earlyEntryTime),
    entryTime: formatTime(group.entryTime),
    exitTime: formatTime(group.exitTime),

    shift: group.shift
      ? {
          ...group.shift,
          earlyEntryTime: formatTime(group.shift.earlyEntryTime),
          startTime: formatTime(group.shift.startTime),
          endTime: formatTime(group.shift.endTime),
        }
      : null,

    effectiveSchedule: {
      earlyEntryTime: formatTime(effective.earlyEntryTime),
      entryTime: formatTime(effective.entryTime),
      exitTime: formatTime(effective.exitTime),
      toleranceMinutes: effective.toleranceMinutes,
    },
  };
}

@Injectable()
export class CycleGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(cycleId: number) {
    const cycle = await this.prisma.cycle.findUnique({
      where: { id: cycleId },
      select: { id: true },
    });

    if (!cycle) {
      throw new NotFoundException('El ciclo no existe.');
    }

    const [groups, counts] = await Promise.all([
      this.prisma.cycleGroup.findMany({
        where: { cycleId },
        select: groupSelect,

        orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      }),

      this.prisma.enrollment.groupBy({
        by: ['cycleGroupId'],

        where: {
          cycleId,
          cycleGroupId: { not: null },
          status: 'ACTIVE',
        },

        _count: {
          _all: true,
        },
      }),
    ]);

    const activeEnrollments = new Map(counts.map((item) => [item.cycleGroupId, item._count._all]));

    return groups.map((group) => ({
      ...formatGroup(group),
      activeEnrollments: activeEnrollments.get(group.id) ?? 0,
    }));
  }

  async findOne(cycleId: number, id: number) {
    const group = await this.prisma.cycleGroup.findFirst({
      where: {
        id,
        cycleId,
      },
      select: groupSelect,
    });

    if (!group) {
      throw new NotFoundException('El grupo no existe.');
    }

    return formatGroup(group);
  }

  async save(cycleId: number, dto: CycleGroupDto, userId: string, id?: number) {
    if (!!dto.entryTime !== !!dto.exitTime) {
      throw new BadRequestException('Debes indicar ambas horas del grupo.');
    }

    if (dto.entryTime && dto.exitTime && dto.exitTime <= dto.entryTime) {
      throw new BadRequestException('La hora de salida debe ser posterior a la entrada.');
    }

    return this.prisma.$transaction(
      async (tx) => {
        await this.validateCycle(tx, cycleId);

        const current =
          id === undefined
            ? null
            : await tx.cycleGroup.findFirst({
                where: {
                  id,
                  cycleId,
                },
                select: groupSelect,
              });

        if (id !== undefined && !current) {
          throw new NotFoundException('El grupo no existe.');
        }

        const areaId = dto.areaId ?? null;
        const shiftId = dto.shiftId ?? null;
        const classroomId = dto.classroomId ?? null;

        await this.validateAssignments(
          tx,
          {
            areaId,
            shiftId,
            classroomId,
          },
          current,
        );

        const data = {
          name: dto.name,
          areaId,
          shiftId,
          classroomId,
          modality: dto.modality ?? null,
          earlyEntryTime:
            dto.earlyEntryTime === undefined
              ? (current?.earlyEntryTime ?? null)
              : parseTime(dto.earlyEntryTime),
          entryTime: parseTime(dto.entryTime),
          exitTime: parseTime(dto.exitTime),
          toleranceMinutes: dto.toleranceMinutes ?? null,
          observations: dto.observations?.trim() || null,
        };

        const previousData = current ? groupSnapshot(current) : null;

        if (current && previousData) {
          const newData = {
            ...previousData,
            ...data,
            earlyEntryTime: formatTime(data.earlyEntryTime),
            entryTime: dto.entryTime ?? null,
            exitTime: dto.exitTime ?? null,
          };

          if (JSON.stringify(previousData) === JSON.stringify(newData)) {
            return formatGroup(current);
          }

          const assignmentChanged =
            current.areaId !== areaId ||
            current.shiftId !== shiftId ||
            current.classroomId !== classroomId ||
            current.modality !== data.modality;

          if (assignmentChanged) {
            const enrollment = await tx.enrollment.findFirst({
              where: { cycleGroupId: current.id },
              select: { id: true },
            });

            if (enrollment) {
              throw new ConflictException(
                'El grupo tiene matrículas registradas. No se pueden modificar sus asignaciones académicas.',
              );
            }
          }
        }

        const shift =
          shiftId === current?.shiftId
            ? (current?.shift ?? null)
            : shiftId === null
              ? null
              : await tx.shift.findUnique({
                  where: { id: shiftId },
                  select: {
                    earlyEntryTime: true,
                    startTime: true,
                    endTime: true,
                    toleranceMinutes: true,
                  },
                });

        const effective = resolveAttendanceSchedule(null, data, shift);

        if (effective.entryTime || effective.exitTime || effective.earlyEntryTime) {
          validateAttendanceSchedule(effective);
        } else if (current) {
          const previous = resolveAttendanceSchedule(null, current, current.shift);
          if (previous.entryTime || previous.exitTime || previous.earlyEntryTime) {
            const enrollment = await tx.enrollment.findFirst({
              where: { cycleGroupId: current.id, status: 'ACTIVE' },
              select: { id: true },
            });
            if (enrollment) {
              throw new BadRequestException(
                'El grupo tiene matrículas activas. No puedes eliminar su horario.',
              );
            }
          }
        }

        if (current) {
          const schedules = await tx.cycleGroupSchedule.findMany({
            where: { cycleGroupId: current.id },
            select: {
              dayOfWeek: true,
              earlyEntryTime: true,
              entryTime: true,
              exitTime: true,
              toleranceMinutes: true,
            },
          });

          for (const schedule of schedules) {
            try {
              validateAttendanceSchedule(resolveAttendanceSchedule(schedule, data, shift));
            } catch (error) {
              if (!(error instanceof BadRequestException)) {
                throw error;
              }
              throw new BadRequestException(`Día ${schedule.dayOfWeek}: ${error.message}`);
            }
          }
        }

        const saved =
          id === undefined
            ? await tx.cycleGroup.create({
                data: {
                  cycleId,
                  ...data,
                },
                select: groupSelect,
              })
            : await tx.cycleGroup.update({
                where: { id },
                data,
                select: groupSelect,
              });

        await this.auditService.log(
          {
            module: 'CYCLES',
            action: current ? 'UPDATE' : 'CREATE',
            entity: 'cycle_groups',
            entityId: saved.id,
            ...(previousData && { previousData }),
            newData: groupSnapshot(saved),
            performedBy: userId,
          },
          tx,
        );

        return formatGroup(saved);
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async updateStatus(cycleId: number, id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.validateCycle(tx, cycleId);

        const current = await tx.cycleGroup.findFirst({
          where: {
            id,
            cycleId,
          },
          select: groupSelect,
        });

        if (!current) {
          throw new NotFoundException('El grupo no existe.');
        }

        if (current.isActive === isActive) {
          return formatGroup(current);
        }

        if (!isActive) {
          const enrollment = await tx.enrollment.findFirst({
            where: {
              cycleGroupId: id,
              status: 'ACTIVE',
            },
            select: { id: true },
          });

          if (enrollment) {
            throw new ConflictException('El grupo todavía tiene matrículas activas.');
          }
        }

        if (isActive) {
          if (
            (current.area && !current.area.isActive) ||
            (current.shift && !current.shift.isActive) ||
            (current.classroom && !current.classroom.isActive)
          ) {
            throw new ConflictException('El grupo tiene catálogos asignados que están inactivos.');
          }
        }

        const saved = await tx.cycleGroup.update({
          where: { id },
          data: { isActive },
          select: groupSelect,
        });

        await this.auditService.log(
          {
            module: 'CYCLES',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'cycle_groups',
            entityId: id,
            previousData: {
              isActive: current.isActive,
            },
            newData: { isActive },
            performedBy: userId,
          },
          tx,
        );

        return formatGroup(saved);
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  private async validateCycle(tx: Prisma.TransactionClient, cycleId: number) {
    const cycle = await tx.cycle.findUnique({
      where: { id: cycleId },

      select: {
        status: true,

        academicPeriod: {
          select: {
            status: true,
          },
        },
      },
    });

    if (!cycle) {
      throw new NotFoundException('El ciclo no existe.');
    }

    if (cycle.status === 'FINISHED' || cycle.status === 'CANCELLED') {
      throw new ConflictException('El ciclo no permite modificaciones.');
    }

    if (cycle.academicPeriod.status !== 'PLANNED' && cycle.academicPeriod.status !== 'ACTIVE') {
      throw new ConflictException('El periodo académico no permite modificaciones.');
    }
  }

  private async validateAssignments(
    tx: Prisma.TransactionClient,
    assignments: {
      areaId: number | null;
      shiftId: number | null;
      classroomId: number | null;
    },
    current: GroupRecord | null,
  ) {
    const { areaId, shiftId, classroomId } = assignments;

    const [area, shift, classroom] = await Promise.all([
      areaId !== null && areaId !== current?.areaId
        ? tx.area.findUnique({
            where: { id: areaId },
            select: { isActive: true },
          })
        : undefined,

      shiftId !== null && shiftId !== current?.shiftId
        ? tx.shift.findUnique({
            where: { id: shiftId },
            select: { isActive: true },
          })
        : undefined,

      classroomId !== null && classroomId !== current?.classroomId
        ? tx.classroom.findUnique({
            where: { id: classroomId },
            select: { isActive: true },
          })
        : undefined,
    ]);

    if (area === null) {
      throw new NotFoundException('El área no existe.');
    }

    if (area && !area.isActive) {
      throw new ConflictException('El área está inactiva.');
    }

    if (shift === null) {
      throw new NotFoundException('El turno no existe.');
    }

    if (shift && !shift.isActive) {
      throw new ConflictException('El turno está inactivo.');
    }

    if (classroom === null) {
      throw new NotFoundException('El aula no existe.');
    }

    if (classroom && !classroom.isActive) {
      throw new ConflictException('El aula está inactiva.');
    }
  }
}
