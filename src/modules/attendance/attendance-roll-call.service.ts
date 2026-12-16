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
  formatAttendanceTime,
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
} from './attendance-time.util';

import { QueryRollCallDto, SaveRollCallDto } from './dto/attendance-roll-call.dto';

import { updateRollCallAttendances } from './attendance-roll-call-update.util';

import { hasRecoveryConflict, loadRecoveryWindows } from './attendance-recovery-conflict.util';

const shiftSelect = {
  id: true,
  name: true,
  isActive: true,
  earlyEntryTime: true,
  startTime: true,
  endTime: true,
  toleranceMinutes: true,
} satisfies Prisma.ShiftSelect;

const attendanceSelect = {
  id: true,
  studentId: true,
  enrollmentId: true,
  actualShiftId: true,
  status: true,
  entryAt: true,
  registrationMethod: true,
  isJustified: true,
  justification: true,
  observations: true,

  scheduledEarlyEntryTime: true,
  scheduledEntryTime: true,
  scheduledExitTime: true,
  appliedToleranceMinutes: true,

  recovery: {
    select: {
      id: true,
      status: true,
    },
  },
} satisfies Prisma.AttendanceSelect;

type RollCallAttendance = Prisma.AttendanceGetPayload<{
  select: typeof attendanceSelect;
}>;

@Injectable()
export class AttendanceRollCallService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async findAll(dto: QueryRollCallDto) {
    const now = new Date();
    const date = getAttendanceDate(now);

    return this.prisma.$transaction(
      async (tx) => {
        const context = await this.loadContext(tx, dto.cycleGroupId, date);

        const attendanceByStudent = new Map(
          context.attendances.map((attendance) => [attendance.studentId, attendance]),
        );

        return {
          date: formatDateOnly(date),

          group: {
            id: context.group.id,
            name: context.group.name,
            modality: context.group.modality,

            cycle: {
              id: context.group.cycle.id,
              name: context.group.cycle.name,
            },
          },

          students: context.enrollments.map((enrollment) => {
            const attendance = attendanceByStudent.get(enrollment.studentId) ?? null;

            const locked =
              enrollment.activeEnrollmentCount > 1 || this.isLocked(attendance, enrollment.id);

            return {
              enrollmentId: enrollment.id,
              student: enrollment.student,

              modality: enrollment.modality ?? context.group.modality ?? 'PRESENTIAL',

              attendance: attendance
                ? {
                    id: attendance.id,
                    status: attendance.status,
                    entryAt: attendance.entryAt?.toISOString() ?? null,
                    registrationMethod: attendance.registrationMethod,
                    isJustified: attendance.isJustified,
                    justification: attendance.justification,
                    observations: attendance.observations,
                    recoveryStatus: attendance.recovery?.status ?? null,
                  }
                : null,

              locked,

              lockReason:
                enrollment.activeEnrollmentCount > 1
                  ? 'El estudiante tiene más de una matrícula vigente.'
                  : locked
                    ? 'La asistencia ya está registrada o protegida.'
                    : null,
            };
          }),
        };
      },
      {
        isolationLevel: 'RepeatableRead',
      },
    );
  }

  async save(dto: SaveRollCallDto, userId: string) {
    const now = new Date();
    const date = getAttendanceDate(now);
    const requestedDate = parseDateOnly(dto.date);
    const currentSeconds = getLimaTimeSeconds(now);

    if (requestedDate.getTime() !== date.getTime()) {
      throw new BadRequestException(
        'El pase de lista solo permite registrar asistencias del día actual.',
      );
    }

    const enrollmentIds = dto.items.map((item) => item.enrollmentId);

    if (new Set(enrollmentIds).size !== enrollmentIds.length) {
      throw new BadRequestException('La lista contiene matrículas repetidas.');
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const context = await this.loadContext(tx, dto.cycleGroupId, date);

          const enrollmentById = new Map(
            context.enrollments.map((enrollment) => [enrollment.id, enrollment]),
          );

          const attendanceByStudent = new Map(
            context.attendances.map((attendance) => [attendance.studentId, attendance]),
          );

          const requestedEnrollmentIds = new Set(enrollmentIds);

          const recoveryWindows = await loadRecoveryWindows(
            tx,
            context.enrollments
              .filter((enrollment) => requestedEnrollmentIds.has(enrollment.id))
              .map((enrollment) => enrollment.studentId),
            date,
          );

          const inserts: Prisma.AttendanceCreateManyInput[] = [];

          const updates: {
            attendanceId: number;
            status: 'PRESENT' | 'LATE' | 'ABSENT';
            observations: string | null;
          }[] = [];

          const auditChanges: {
            enrollmentId: number;
            studentId: number;
            attendanceId: number | null;
            previousStatus: string | null;
            previousRegistrationMethod: string | null;
            previousObservations: string | null;
            status: string;
            observations: string | null;
            scheduledEarlyEntryTime: string | null;
            scheduledEntryTime: string | null;
            scheduledExitTime: string | null;
            appliedToleranceMinutes: number | null;
          }[] = [];

          let unchanged = 0;

          for (const item of dto.items) {
            const enrollment = enrollmentById.get(item.enrollmentId);

            if (!enrollment) {
              throw new BadRequestException(
                `La matrícula ${item.enrollmentId} no pertenece a la lista vigente.`,
              );
            }

            if (enrollment.activeEnrollmentCount > 1) {
              throw new ConflictException(
                `El estudiante ${enrollment.student.code} tiene más de una matrícula vigente.`,
              );
            }

            const existing = attendanceByStudent.get(enrollment.studentId) ?? null;

            if (this.isLocked(existing, enrollment.id)) {
              throw new ConflictException(
                `La asistencia de ${enrollment.student.code} está protegida.`,
              );
            }

            const observations =
              item.observations !== undefined
                ? item.observations?.trim() || null
                : (existing?.observations ?? null);

            if (
              existing &&
              existing.status === item.status &&
              existing.observations === observations
            ) {
              unchanged++;
              continue;
            }

            const modality = enrollment.modality ?? context.group.modality ?? 'PRESENTIAL';

            const isVirtual = modality === 'VIRTUAL';

            const shift = enrollment.shift ?? context.group.shift ?? null;

            if (context.group.shiftId && shift?.id !== context.group.shiftId) {
              throw new ConflictException(
                `El turno de ${enrollment.student.code} no coincide con el grupo.`,
              );
            }

            if (!isVirtual && (!shift || !shift.isActive)) {
              throw new ConflictException(
                `El turno de ${enrollment.student.code} no está disponible.`,
              );
            }

            const resolved = resolveAttendanceSchedule(
              context.group.schedules[0] ?? null,
              context.group,
              shift,
            );

            const scheduledValues = existing
              ? {
                  earlyEntryTime: existing.scheduledEarlyEntryTime,
                  entryTime: existing.scheduledEntryTime,
                  exitTime: existing.scheduledExitTime,
                  toleranceMinutes: existing.appliedToleranceMinutes,
                }
              : resolved;

            let schedule: ReturnType<typeof validateAttendanceSchedule> | null = null;

            if (!isVirtual) {
              if (scheduledValues.toleranceMinutes === null) {
                throw new ConflictException(
                  `El horario histórico de ${enrollment.student.code} está incompleto.`,
                );
              }

              schedule = validateAttendanceSchedule({
                ...scheduledValues,
                toleranceMinutes: scheduledValues.toleranceMinutes,
              });

              if (currentSeconds < schedule.earlySeconds) {
                throw new ConflictException(
                  `Todavía no comienza el horario permitido de ${enrollment.student.code}.`,
                );
              }

              if (item.status === 'ABSENT' && currentSeconds <= schedule.deadlineSeconds) {
                throw new ConflictException(
                  `La tolerancia de ${enrollment.student.code} todavía no finaliza.`,
                );
              }
            }

            if (
              hasRecoveryConflict(
                recoveryWindows.get(enrollment.studentId) ?? [],
                schedule?.entryTime ?? null,
                schedule?.exitTime ?? null,
              )
            ) {
              throw new ConflictException(
                `Existe una recuperación superpuesta para ${enrollment.student.code}.`,
              );
            }

            const data = {
              studentId: enrollment.studentId,
              enrollmentId: enrollment.id,

              actualShiftId: existing ? existing.actualShiftId : (shift?.id ?? null),

              attendanceDate: date,

              entryAt: item.status === 'ABSENT' ? null : now,

              status: item.status,
              registrationMethod: 'BULK' as const,

              scheduledEarlyEntryTime: existing
                ? existing.scheduledEarlyEntryTime
                : (schedule?.earlyEntryTime ?? null),

              scheduledEntryTime: existing
                ? existing.scheduledEntryTime
                : (schedule?.entryTime ?? null),

              scheduledExitTime: existing
                ? existing.scheduledExitTime
                : (schedule?.exitTime ?? null),

              appliedToleranceMinutes: existing
                ? existing.appliedToleranceMinutes
                : (schedule?.toleranceMinutes ?? null),

              isRecovery: false,
              isJustified: false,

              justification: null,
              justifiedAt: null,
              justifiedBy: null,

              observations,
              registeredBy: userId,
            } satisfies Prisma.AttendanceCreateManyInput;

            if (existing) {
              updates.push({
                attendanceId: existing.id,
                status: item.status,
                observations,
              });
            } else {
              inserts.push(data);
            }

            auditChanges.push({
              enrollmentId: enrollment.id,
              studentId: enrollment.studentId,

              attendanceId: existing?.id ?? null,
              previousStatus: existing?.status ?? null,

              previousRegistrationMethod: existing?.registrationMethod ?? null,

              previousObservations: existing?.observations ?? null,

              status: item.status,
              observations,

              scheduledEarlyEntryTime: formatAttendanceTime(data.scheduledEarlyEntryTime),

              scheduledEntryTime: formatAttendanceTime(data.scheduledEntryTime),

              scheduledExitTime: formatAttendanceTime(data.scheduledExitTime),

              appliedToleranceMinutes: data.appliedToleranceMinutes,
            });
          }

          if (inserts.length > 0) {
            await tx.attendance.createMany({
              data: inserts,
            });
          }

          const updated = await updateRollCallAttendances(tx, updates, now, userId);

          if (auditChanges.length > 0) {
            await this.audit.log(
              {
                module: 'ATTENDANCE',
                action: 'BULK_UPDATE',
                entity: 'CycleGroup',
                entityId: context.group.id,

                newData: {
                  date: formatDateOnly(date),
                  registeredAt: now.toISOString(),
                  created: inserts.length,
                  updated,
                  changes: auditChanges,
                },

                description: 'Registro masivo mediante pase de lista.',

                performedBy: userId,
              },
              tx,
            );
          }

          return {
            date: formatDateOnly(date),
            cycleGroupId: context.group.id,
            created: inserts.length,
            updated,
            unchanged,
            total: inserts.length + updated,
          };
        },
        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 20000,
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.code === 'P2002')
      ) {
        throw new ConflictException(
          'Las asistencias cambiaron durante el registro. Actualiza la lista y vuelve a intentarlo.',
        );
      }

      throw error;
    }
  }

  private async loadContext(tx: Prisma.TransactionClient, groupId: number, date: Date) {
    const dayOfWeek = getIsoWeekday(date);

    const group = await tx.cycleGroup.findUnique({
      where: {
        id: groupId,
      },

      select: {
        id: true,
        name: true,
        isActive: true,
        shiftId: true,
        modality: true,

        earlyEntryTime: true,
        entryTime: true,
        exitTime: true,
        toleranceMinutes: true,

        shift: {
          select: shiftSelect,
        },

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

        cycle: {
          select: {
            id: true,
            name: true,
            status: true,
            startDate: true,
            endDate: true,
            attendanceDays: true,
            academicPeriodId: true,

            academicPeriod: {
              select: {
                status: true,
                startDate: true,
                endDate: true,
              },
            },
          },
        },
      },
    });

    if (!group) {
      throw new NotFoundException('El grupo no existe.');
    }

    if (!group.isActive) {
      throw new ConflictException('El grupo está inactivo.');
    }

    const cycle = group.cycle;
    const period = cycle.academicPeriod;

    if (cycle.status !== 'ACTIVE' || cycle.startDate > date || cycle.endDate < date) {
      throw new ConflictException('El ciclo académico no está vigente.');
    }

    if (period.status !== 'ACTIVE' || period.startDate > date || period.endDate < date) {
      throw new ConflictException('El periodo académico no está vigente.');
    }

    const events = await tx.academicCalendar.findMany({
      where: {
        academicPeriodId: cycle.academicPeriodId,
        eventDate: date,
        isActive: true,

        OR: [{ cycleId: null }, { cycleId: cycle.id }],
      },

      select: {
        cycleId: true,
        title: true,
        requiresAttendance: true,
      },
    });

    const specificEvents = events.filter((event) => event.cycleId === cycle.id);

    const applicableEvents = specificEvents.length > 0 ? specificEvents : events;

    const suspended = applicableEvents.find((event) => !event.requiresAttendance);

    if (suspended) {
      throw new ConflictException(`No corresponde registrar asistencia: ${suspended.title}.`);
    }

    const specialClass = applicableEvents.some((event) => event.requiresAttendance);

    if (!specialClass && !cycle.attendanceDays.includes(dayOfWeek)) {
      throw new ConflictException('Hoy no corresponde asistir a clases.');
    }

    const enrollmentWhere = {
      status: 'ACTIVE',

      startDate: {
        lte: date,
      },

      endDate: {
        gte: date,
      },
    } satisfies Prisma.EnrollmentWhereInput;

    const enrollments = await tx.enrollment.findMany({
      where: {
        ...enrollmentWhere,

        cycleGroupId: groupId,
        cycleId: cycle.id,

        student: {
          isActive: true,
        },
      },

      select: {
        id: true,
        studentId: true,
        modality: true,

        shift: {
          select: shiftSelect,
        },

        student: {
          select: {
            id: true,
            code: true,
            firstNames: true,
            lastNames: true,

            _count: {
              select: {
                enrollments: {
                  where: enrollmentWhere,
                },
              },
            },
          },
        },
      },

      orderBy: [
        {
          student: {
            lastNames: 'asc',
          },
        },
        {
          student: {
            firstNames: 'asc',
          },
        },
      ],
    });

    const studentIds = enrollments.map((enrollment) => enrollment.studentId);

    const attendances = studentIds.length
      ? await tx.attendance.findMany({
          where: {
            attendanceDate: date,

            studentId: {
              in: studentIds,
            },
          },

          select: attendanceSelect,
        })
      : [];

    return {
      group,

      enrollments: enrollments.map((enrollment) => ({
        id: enrollment.id,
        studentId: enrollment.studentId,
        modality: enrollment.modality,
        shift: enrollment.shift,

        student: {
          id: enrollment.student.id,
          code: enrollment.student.code,
          firstNames: enrollment.student.firstNames,
          lastNames: enrollment.student.lastNames,
        },

        activeEnrollmentCount: enrollment.student._count.enrollments,
      })),

      attendances,
    };
  }

  private isLocked(attendance: RollCallAttendance | null, enrollmentId: number) {
    if (!attendance) {
      return false;
    }

    if (attendance.enrollmentId !== enrollmentId) {
      return true;
    }

    if (attendance.isJustified) {
      return true;
    }

    if (attendance.recovery) {
      return true;
    }

    return !(attendance.status === 'ABSENT' && attendance.registrationMethod === 'SYSTEM');
  }
}
