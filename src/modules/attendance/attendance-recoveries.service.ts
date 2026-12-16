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

import {
  getAttendanceDate,
  getIsoWeekday,
  getLimaTimeSeconds,
  getScheduleTimeSeconds,
  formatAttendanceTime,
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
  evaluateAttendanceWindow,
} from './attendance-time.util';

import { schedulesOverlap } from './attendance-recovery-overlap.util';
import { resolveCalendarAttendance } from './academic-calendar.util';

import {
  ScheduleRecoveryDto,
  CancelRecoveryDto,
  QueryRecoveriesDto,
} from './dto/attendance-recovery.dto';

const recoverySelect = {
  id: true,
  attendanceId: true,
  cycleId: true,
  cycleGroupId: true,
  shiftId: true,
  recoveryDate: true,
  status: true,
  entryAt: true,
  scheduledEarlyEntryTime: true,
  scheduledEntryTime: true,
  scheduledExitTime: true,
  appliedToleranceMinutes: true,
  attendanceStatus: true,
  observations: true,
  cancellationReason: true,
  registeredBy: true,
  confirmedBy: true,
  cancelledBy: true,
  confirmedAt: true,
  cancelledAt: true,
  createdAt: true,
  updatedAt: true,

  attendance: {
    select: {
      id: true,
      studentId: true,
      enrollmentId: true,
      attendanceDate: true,
      status: true,
      isJustified: true,
      justification: true,
      actualShiftId: true,
      scheduledExitTime: true,

      student: {
        select: {
          id: true,
          code: true,
          firstNames: true,
          lastNames: true,
          isActive: true,
        },
      },

      enrollment: {
        select: {
          id: true,

          cycle: {
            select: {
              id: true,
              name: true,
            },
          },

          cycleGroup: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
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

  shift: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.AttendanceRecoverySelect;

type RecoveryRecord = Prisma.AttendanceRecoveryGetPayload<{
  select: typeof recoverySelect;
}>;

type RecoverySchedule = ReturnType<typeof validateAttendanceSchedule>;

@Injectable()
export class AttendanceRecoveriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  schedule(dto: ScheduleRecoveryDto, userId: string) {
    return this.save(dto, userId, false);
  }

  registerImmediate(dto: ScheduleRecoveryDto, userId: string) {
    return this.save(dto, userId, true);
  }

  private async save(dto: ScheduleRecoveryDto, userId: string, immediate: boolean) {
    const now = new Date();
    const today = getAttendanceDate(now);
    const recoveryDate = parseDateOnly(dto.recoveryDate);

    if (recoveryDate < today) {
      throw new BadRequestException('No puedes programar una recuperación para una fecha pasada.');
    }

    if (immediate && recoveryDate.getTime() !== today.getTime()) {
      throw new BadRequestException('La recuperación inmediata debe corresponder al día actual.');
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const attendance = await tx.attendance.findUnique({
            where: {
              id: dto.attendanceId,
            },

            select: {
              id: true,
              studentId: true,
              status: true,
              attendanceDate: true,
              actualShiftId: true,
              scheduledEntryTime: true,
              scheduledExitTime: true,

              student: {
                select: {
                  code: true,
                  isActive: true,
                },
              },

              enrollment: {
                select: {
                  cycleId: true,
                  cycleGroupId: true,
                },
              },
            },
          });

          if (!attendance) {
            throw new NotFoundException('La asistencia original no existe.');
          }

          if (attendance.status !== 'ABSENT') {
            throw new ConflictException('Solo se pueden recuperar faltas.');
          }

          if (!attendance.student.isActive) {
            throw new ConflictException('El estudiante está inactivo.');
          }

          if (attendance.attendanceDate > today) {
            throw new ConflictException('No se puede recuperar una falta futura.');
          }

          if (recoveryDate < attendance.attendanceDate) {
            throw new BadRequestException('La recuperación no puede ser anterior a la falta.');
          }

          const current = await tx.attendanceRecovery.findUnique({
            where: {
              attendanceId: attendance.id,
            },

            select: recoverySelect,
          });

          if (current?.status === 'COMPLETED') {
            throw new ConflictException('Esta falta ya fue recuperada.');
          }

          const sameDate = recoveryDate.getTime() === attendance.attendanceDate.getTime();

          const sameAssignment =
            attendance.enrollment.cycleId === dto.cycleId &&
            attendance.enrollment.cycleGroupId === (dto.cycleGroupId ?? null) &&
            attendance.actualShiftId === dto.shiftId;

          if (sameDate && sameAssignment) {
            throw new ConflictException(
              'Para ingresar a su turno habitual utiliza el registro ordinario de asistencia.',
            );
          }

          const schedule = await this.loadSchedule(
            tx,
            dto.cycleId,
            dto.cycleGroupId ?? null,
            dto.shiftId,
            recoveryDate,
            today,
          );

          if (
            recoveryDate.getTime() === today.getTime() &&
            getLimaTimeSeconds(now) > schedule.exitSeconds
          ) {
            throw new ConflictException('El turno de recuperación ya finalizó.');
          }

          await this.validateAvailability(
            tx,
            attendance.studentId,
            recoveryDate,
            schedule,
            current?.id ?? null,
          );

          let attendanceStatus: 'PRESENT' | 'LATE' | null = null;

          if (immediate) {
            attendanceStatus = this.getEntryStatus(now, schedule);
          }

          const completed = attendanceStatus !== null;

          const data = {
            attendanceId: attendance.id,
            cycleId: dto.cycleId,
            cycleGroupId: dto.cycleGroupId ?? null,
            shiftId: dto.shiftId,
            recoveryDate,

            status: completed ? ('COMPLETED' as const) : ('PLANNED' as const),

            entryAt: completed ? now : null,

            scheduledEarlyEntryTime: schedule.earlyEntryTime,

            scheduledEntryTime: schedule.entryTime,

            scheduledExitTime: schedule.exitTime,

            appliedToleranceMinutes: schedule.toleranceMinutes,

            attendanceStatus,

            observations:
              dto.observations !== undefined
                ? dto.observations?.trim() || null
                : (current?.observations ?? null),

            cancellationReason: null,
            registeredBy: userId,
            confirmedBy: completed ? userId : null,
            confirmedAt: completed ? now : null,
            cancelledBy: null,
            cancelledAt: null,
          } satisfies Prisma.AttendanceRecoveryUncheckedCreateInput;

          const saved = current
            ? await tx.attendanceRecovery.update({
                where: {
                  id: current.id,
                },

                data,
                select: recoverySelect,
              })
            : await tx.attendanceRecovery.create({
                data,
                select: recoverySelect,
              });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: current ? 'UPDATE' : 'CREATE',
              entity: 'AttendanceRecovery',
              entityId: saved.id,

              previousData: current ? this.snapshot(current) : undefined,

              newData: this.snapshot(saved),

              description: completed
                ? `Recuperación inmediata de ${attendance.student.code}.`
                : current
                  ? `Reprogramación de recuperación de ${attendance.student.code}.`
                  : `Programación de recuperación de ${attendance.student.code}.`,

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

  async confirm(id: number, userId: string) {
    const now = new Date();
    const today = getAttendanceDate(now);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.attendanceRecovery.findUnique({
            where: { id },
            select: recoverySelect,
          });

          if (!current) {
            throw new NotFoundException('La recuperación no existe.');
          }

          if (current.status === 'COMPLETED') {
            return this.serialize(current);
          }

          if (current.status !== 'PLANNED') {
            throw new ConflictException('La recuperación no está pendiente.');
          }

          if (current.attendance.status !== 'ABSENT') {
            throw new ConflictException('La asistencia original ya no corresponde a una falta.');
          }

          if (!current.attendance.student.isActive) {
            throw new ConflictException('El estudiante está inactivo.');
          }

          if (current.recoveryDate.getTime() !== today.getTime()) {
            throw new ConflictException(
              'La recuperación solo puede confirmarse en su fecha programada.',
            );
          }

          const schedule = await this.loadSchedule(
            tx,
            current.cycleId,
            current.cycleGroupId,
            current.shiftId,
            today,
            today,
          );

          const attendanceStatus = this.getEntryStatus(now, schedule);

          await this.validateAvailability(
            tx,
            current.attendance.studentId,
            today,
            schedule,
            current.id,
          );

          const saved = await tx.attendanceRecovery.update({
            where: { id },

            data: {
              status: 'COMPLETED',
              attendanceStatus,
              entryAt: now,
              confirmedAt: now,
              confirmedBy: userId,

              scheduledEarlyEntryTime: schedule.earlyEntryTime,

              scheduledEntryTime: schedule.entryTime,

              scheduledExitTime: schedule.exitTime,

              appliedToleranceMinutes: schedule.toleranceMinutes,
            },

            select: recoverySelect,
          });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: 'UPDATE',
              entity: 'AttendanceRecovery',
              entityId: id,

              previousData: this.snapshot(current),
              newData: this.snapshot(saved),

              description: `Confirmación de recuperación de ${current.attendance.student.code}.`,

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

  async cancel(id: number, dto: CancelRecoveryDto, userId: string) {
    const reason = dto.reason.trim();

    if (reason.length < 3) {
      throw new BadRequestException('Ingresa el motivo de cancelación.');
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.attendanceRecovery.findUnique({
            where: { id },
            select: recoverySelect,
          });

          if (!current) {
            throw new NotFoundException('La recuperación no existe.');
          }

          if (current.status === 'COMPLETED') {
            throw new ConflictException('No se puede cancelar una recuperación completada.');
          }

          if (current.status === 'CANCELLED') {
            if (current.cancellationReason === reason) {
              return this.serialize(current);
            }

            throw new ConflictException('La recuperación ya está cancelada.');
          }

          const saved = await tx.attendanceRecovery.update({
            where: { id },

            data: {
              status: 'CANCELLED',
              cancellationReason: reason,
              cancelledAt: new Date(),
              cancelledBy: userId,
            },

            select: recoverySelect,
          });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: 'CANCEL',
              entity: 'AttendanceRecovery',
              entityId: id,

              previousData: this.snapshot(current),
              newData: this.snapshot(saved),

              description: 'Cancelación de recuperación de asistencia.',

              performedBy: userId,
            },
            tx,
          );

          return this.serialize(saved);
        },

        {
          isolationLevel: 'Serializable',
        },
      );
    } catch (error) {
      this.handleTransactionError(error);
    }
  }

  async findOne(id: number) {
    const recovery = await this.prisma.attendanceRecovery.findUnique({
      where: { id },
      select: recoverySelect,
    });

    if (!recovery) {
      throw new NotFoundException('La recuperación no existe.');
    }

    return this.serialize(recovery);
  }

  async findAll(dto: QueryRecoveriesDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const where: Prisma.AttendanceRecoveryWhereInput = {};

    if (dto.date) {
      where.recoveryDate = parseDateOnly(dto.date);
    }

    if (dto.status) {
      where.status = dto.status;
    }

    if (dto.cycleId) {
      where.cycleId = dto.cycleId;
    }

    if (dto.shiftId) {
      where.shiftId = dto.shiftId;
    }

    if (dto.studentId) {
      where.attendance = {
        studentId: dto.studentId,
      };
    }

    if (dto.search?.trim()) {
      const terms = dto.search.trim().split(/\s+/);

      where.AND = terms.map((term) => ({
        attendance: {
          student: {
            OR: [
              {
                code: {
                  contains: term,
                  mode: 'insensitive',
                },
              },
              {
                firstNames: {
                  contains: term,
                  mode: 'insensitive',
                },
              },
              {
                lastNames: {
                  contains: term,
                  mode: 'insensitive',
                },
              },
              {
                dni: {
                  contains: term,
                },
              },
            ],
          },
        },
      }));
    }

    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.attendanceRecovery.findMany({
          where,
          select: recoverySelect,

          orderBy: [{ recoveryDate: 'desc' }, { id: 'desc' }],

          skip: (page - 1) * limit,
          take: limit,
        }),

        this.prisma.attendanceRecovery.count({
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

  private async validateAvailability(
    tx: Prisma.TransactionClient,
    studentId: number,
    recoveryDate: Date,
    schedule: RecoverySchedule,
    excludedRecoveryId: number | null,
  ) {
    const recoveries = await tx.attendanceRecovery.findMany({
      where: {
        recoveryDate,

        status: {
          in: ['PLANNED', 'COMPLETED'],
        },

        attendance: {
          studentId,
        },

        ...(excludedRecoveryId !== null
          ? {
              id: {
                not: excludedRecoveryId,
              },
            }
          : {}),
      },

      select: {
        id: true,
        scheduledEntryTime: true,
        scheduledExitTime: true,

        shift: {
          select: {
            name: true,
          },
        },
      },
    });

    const ordinaryAttendance = await tx.attendance.findUnique({
      where: {
        studentId_attendanceDate: {
          studentId,
          attendanceDate: recoveryDate,
        },
      },

      select: {
        id: true,
        status: true,
        scheduledEntryTime: true,
        scheduledExitTime: true,
      },
    });

    for (const recovery of recoveries) {
      if (!recovery.scheduledEntryTime || !recovery.scheduledExitTime) {
        throw new ConflictException(
          'Existe otra recuperación sin un horario válido. Revisa su programación.',
        );
      }

      if (
        schedulesOverlap(
          schedule.entryTime,
          schedule.exitTime,
          recovery.scheduledEntryTime,
          recovery.scheduledExitTime,
        )
      ) {
        throw new ConflictException(
          `El estudiante ya tiene una recuperación en un horario superpuesto: ${recovery.shift.name}.`,
        );
      }
    }

    if (!ordinaryAttendance) {
      await this.validateOrdinarySchedule(tx, studentId, recoveryDate, schedule);
      return;
    }

    if (!ordinaryAttendance.scheduledEntryTime || !ordinaryAttendance.scheduledExitTime) {
      throw new ConflictException(
        'La asistencia ordinaria del día no tiene un horario verificable. Requiere revisión manual.',
      );
    }

    if (
      schedulesOverlap(
        schedule.entryTime,
        schedule.exitTime,
        ordinaryAttendance.scheduledEntryTime,
        ordinaryAttendance.scheduledExitTime,
      )
    ) {
      throw new ConflictException(
        'El horario de recuperación se superpone con el turno habitual del estudiante.',
      );
    }

    if (
      ordinaryAttendance.status === 'ABSENT' &&
      getScheduleTimeSeconds(schedule.entryTime) <
        getScheduleTimeSeconds(ordinaryAttendance.scheduledExitTime)
    ) {
      throw new ConflictException(
        'La recuperación del mismo día debe realizarse después del turno habitual registrado como falta.',
      );
    }
  }

  private async validateOrdinarySchedule(
    tx: Prisma.TransactionClient,
    studentId: number,
    date: Date,
    recoverySchedule: RecoverySchedule,
  ) {
    const dayOfWeek = getIsoWeekday(date);

    const shiftSelect = {
      id: true,
      isActive: true,
      earlyEntryTime: true,
      startTime: true,
      endTime: true,
      toleranceMinutes: true,
    } satisfies Prisma.ShiftSelect;

    const enrollments = await tx.enrollment.findMany({
      where: {
        studentId,
        status: 'ACTIVE',
        startDate: { lte: date },
        endDate: { gte: date },
        cycle: {
          status: { in: ['ACTIVE', 'PLANNED'] },
          startDate: { lte: date },
          endDate: { gte: date },
          academicPeriod: {
            status: { in: ['ACTIVE', 'PLANNED'] },
            startDate: { lte: date },
            endDate: { gte: date },
          },
        },
      },
      take: 2,
      select: {
        modality: true,
        shift: { select: shiftSelect },
        cycle: {
          select: { id: true, academicPeriodId: true, attendanceDays: true },
        },
        cycleGroup: {
          select: {
            isActive: true,
            shiftId: true,
            modality: true,
            earlyEntryTime: true,
            entryTime: true,
            exitTime: true,
            toleranceMinutes: true,
            shift: { select: shiftSelect },
            schedules: {
              where: { dayOfWeek },
              select: {
                earlyEntryTime: true,
                entryTime: true,
                exitTime: true,
                toleranceMinutes: true,
              },
            },
          },
        },
      },
    });

    if (enrollments.length === 0) {
      return;
    }

    if (enrollments.length > 1) {
      throw new ConflictException('La matrícula habitual requiere revisión.');
    }

    const enrollment = enrollments[0];
    const cycle = enrollment.cycle;
    const group = enrollment.cycleGroup;

    const events = await tx.academicCalendar.findMany({
      where: {
        academicPeriodId: cycle.academicPeriodId,
        eventDate: date,
        isActive: true,
        OR: [{ cycleId: null }, { cycleId: cycle.id }],
      },
      select: { cycleId: true, requiresAttendance: true },
    });

    if (!resolveCalendarAttendance(cycle.id, cycle.attendanceDays, dayOfWeek, events)) {
      return;
    }

    const modality = enrollment.modality ?? group?.modality;
    const shift = enrollment.shift ?? group?.shift ?? null;

    if (
      modality === 'VIRTUAL' ||
      (group && !group.isActive) ||
      !shift?.isActive ||
      (group?.shiftId && group.shiftId !== shift.id)
    ) {
      throw new ConflictException(
        'El horario habitual requiere revisión antes de programar la recuperación.',
      );
    }

    const ordinarySchedule = validateAttendanceSchedule(
      resolveAttendanceSchedule(group?.schedules[0] ?? null, group, shift),
    );

    if (
      schedulesOverlap(
        recoverySchedule.entryTime,
        recoverySchedule.exitTime,
        ordinarySchedule.entryTime,
        ordinarySchedule.exitTime,
      )
    ) {
      throw new ConflictException(
        'El horario de recuperación se superpone con el turno habitual del estudiante.',
      );
    }
  }

  private getEntryStatus(now: Date, schedule: RecoverySchedule): 'PRESENT' | 'LATE' {
    const window = evaluateAttendanceWindow(now, schedule);

    if (window === 'BEFORE_WINDOW') {
      throw new ConflictException(
        `El ingreso está permitido desde las ${formatAttendanceTime(schedule.earlyEntryTime)}.`,
      );
    }

    if (window === 'AFTER_WINDOW') {
      throw new ConflictException('El turno de recuperación ya finalizó.');
    }

    return window;
  }

  private async loadSchedule(
    tx: Prisma.TransactionClient,
    cycleId: number,
    cycleGroupId: number | null,
    shiftId: number,
    recoveryDate: Date,
    today: Date,
  ) {
    const dayOfWeek = getIsoWeekday(recoveryDate);

    const cycle = await tx.cycle.findUnique({
      where: {
        id: cycleId,
      },

      select: {
        id: true,
        academicPeriodId: true,
        status: true,
        startDate: true,
        endDate: true,
        attendanceDays: true,

        academicPeriod: {
          select: {
            status: true,
            startDate: true,
            endDate: true,
          },
        },
      },
    });

    const shift = await tx.shift.findUnique({
      where: {
        id: shiftId,
      },

      select: {
        id: true,
        isActive: true,
        earlyEntryTime: true,
        startTime: true,
        endTime: true,
        toleranceMinutes: true,
      },
    });

    const group =
      cycleGroupId !== null
        ? await tx.cycleGroup.findFirst({
            where: {
              id: cycleGroupId,
              cycleId,
            },

            select: {
              id: true,
              shiftId: true,
              modality: true,
              isActive: true,
              earlyEntryTime: true,
              entryTime: true,
              exitTime: true,
              toleranceMinutes: true,

              schedules: {
                where: {
                  dayOfWeek,
                },

                select: {
                  earlyEntryTime: true,
                  entryTime: true,
                  exitTime: true,
                  toleranceMinutes: true,
                },
              },
            },
          })
        : null;

    if (!cycle) {
      throw new NotFoundException('El ciclo de recuperación no existe.');
    }

    if (!shift) {
      throw new NotFoundException('El turno de recuperación no existe.');
    }

    if (!shift.isActive) {
      throw new ConflictException('El turno de recuperación está inactivo.');
    }

    if (cycleGroupId !== null && !group) {
      throw new NotFoundException('El grupo no pertenece al ciclo seleccionado.');
    }

    if (group && !group.isActive) {
      throw new ConflictException('El grupo de recuperación está inactivo.');
    }

    if (group?.modality === 'VIRTUAL') {
      throw new ConflictException('El grupo seleccionado es exclusivamente virtual.');
    }

    if (group?.shiftId && group.shiftId !== shiftId) {
      throw new ConflictException('El turno no coincide con el grupo seleccionado.');
    }

    if (
      !['ACTIVE', 'PLANNED'].includes(cycle.status) ||
      recoveryDate < cycle.startDate ||
      recoveryDate > cycle.endDate
    ) {
      throw new ConflictException('La fecha de recuperación no corresponde a un ciclo disponible.');
    }

    const period = cycle.academicPeriod;

    if (
      !['ACTIVE', 'PLANNED'].includes(period.status) ||
      recoveryDate < period.startDate ||
      recoveryDate > period.endDate
    ) {
      throw new ConflictException(
        'La fecha de recuperación no corresponde a un periodo disponible.',
      );
    }

    if (
      recoveryDate.getTime() === today.getTime() &&
      (cycle.status !== 'ACTIVE' || period.status !== 'ACTIVE')
    ) {
      throw new ConflictException(
        'El ciclo y periodo deben estar activos para recuperar una falta hoy.',
      );
    }

    const events = await tx.academicCalendar.findMany({
      where: {
        academicPeriodId: cycle.academicPeriodId,
        eventDate: recoveryDate,
        isActive: true,

        OR: [{ cycleId: null }, { cycleId }],
      },

      select: {
        cycleId: true,
        title: true,
        requiresAttendance: true,
      },
    });

    const specificEvents = events.filter((event) => event.cycleId === cycleId);

    const applicableEvents = specificEvents.length > 0 ? specificEvents : events;

    const suspended = applicableEvents.find((event) => !event.requiresAttendance);

    if (suspended) {
      throw new ConflictException(`No se puede recuperar la falta: ${suspended.title}.`);
    }

    const specialClass = applicableEvents.some((event) => event.requiresAttendance);

    if (!specialClass && !cycle.attendanceDays.includes(dayOfWeek)) {
      throw new ConflictException('No hay clases en la fecha seleccionada.');
    }

    return validateAttendanceSchedule(
      resolveAttendanceSchedule(group?.schedules[0] ?? null, group, shift),
    );
  }

  private snapshot(recovery: RecoveryRecord) {
    return {
      attendanceId: recovery.attendanceId,
      cycleId: recovery.cycleId,
      cycleGroupId: recovery.cycleGroupId,
      shiftId: recovery.shiftId,

      recoveryDate: formatDateOnly(recovery.recoveryDate),

      status: recovery.status,
      attendanceStatus: recovery.attendanceStatus,

      entryAt: recovery.entryAt?.toISOString() ?? null,

      scheduledEarlyEntryTime: formatAttendanceTime(recovery.scheduledEarlyEntryTime),

      scheduledEntryTime: formatAttendanceTime(recovery.scheduledEntryTime),

      scheduledExitTime: formatAttendanceTime(recovery.scheduledExitTime),

      appliedToleranceMinutes: recovery.appliedToleranceMinutes,

      observations: recovery.observations,
      cancellationReason: recovery.cancellationReason,
      registeredBy: recovery.registeredBy,
      confirmedBy: recovery.confirmedBy,
      cancelledBy: recovery.cancelledBy,

      confirmedAt: recovery.confirmedAt?.toISOString() ?? null,

      cancelledAt: recovery.cancelledAt?.toISOString() ?? null,
    };
  }

  private serialize(recovery: RecoveryRecord) {
    return {
      id: recovery.id,

      ...this.snapshot(recovery),

      attendance: {
        ...recovery.attendance,

        attendanceDate: formatDateOnly(recovery.attendance.attendanceDate),

        scheduledExitTime: formatAttendanceTime(recovery.attendance.scheduledExitTime),
      },

      cycle: recovery.cycle,
      cycleGroup: recovery.cycleGroup,
      shift: recovery.shift,

      createdAt: recovery.createdAt.toISOString(),
      updatedAt: recovery.updatedAt.toISOString(),
    };
  }

  private handleTransactionError(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === 'P2034' || error.code === 'P2002')
    ) {
      throw new ConflictException(
        'La recuperación cambió durante la operación. Actualiza la información y vuelve a intentarlo.',
      );
    }

    throw error;
  }
}
