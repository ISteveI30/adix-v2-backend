import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { parseDateOnly, formatDateOnly, todayDateOnly } from '../../common/utils/date.util';

import { RegisterAttendanceDto } from './dto/register-attendance.dto';

import { AttendanceFilter, QueryAttendanceDto } from './dto/query-attendance.dto';

import {
  evaluateAttendanceWindow,
  formatAttendanceTime,
  getAttendanceDate,
  getIsoWeekday,
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
} from './attendance-time.util';

import { hasRecoveryConflict, loadRecoveryWindows } from './attendance-recovery-conflict.util';

const attendanceSelect = {
  id: true,
  studentId: true,
  enrollmentId: true,
  actualShiftId: true,
  attendanceDate: true,
  entryAt: true,
  status: true,
  registrationMethod: true,
  scheduledEarlyEntryTime: true,
  scheduledEntryTime: true,
  scheduledExitTime: true,
  appliedToleranceMinutes: true,
  isRecovery: true,
  isJustified: true,
  justification: true,
  justifiedAt: true,
  justifiedBy: true,
  observations: true,

  student: {
    select: {
      id: true,
      code: true,
      firstNames: true,
      lastNames: true,
    },
  },

  enrollment: {
    select: {
      id: true,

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
    },
  },

  actualShift: {
    select: {
      id: true,
      name: true,
    },
  },

  recovery: {
    select: {
      id: true,
      status: true,
      recoveryDate: true,
      attendanceStatus: true,
      entryAt: true,
      observations: true,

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

      shift: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
} satisfies Prisma.AttendanceSelect;

type AttendanceRecord = Prisma.AttendanceGetPayload<{
  select: typeof attendanceSelect;
}>;

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async register(dto: RegisterAttendanceDto, userId: string) {
    const studentCode = dto.studentCode.trim().toUpperCase();

    if (!studentCode) {
      throw new BadRequestException('Ingresa el código del estudiante.');
    }

    const entryAt = new Date();
    const attendanceDate = getAttendanceDate(entryAt);
    const dayOfWeek = getIsoWeekday(attendanceDate);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const student = await tx.student.findUnique({
            where: {
              code: studentCode,
            },

            select: {
              id: true,
              isActive: true,
            },
          });

          if (!student) {
            throw new NotFoundException('Estudiante no encontrado.');
          }

          if (!student.isActive) {
            throw new ConflictException('El estudiante está inactivo.');
          }

          const existing = await tx.attendance.findUnique({
            where: {
              studentId_attendanceDate: {
                studentId: student.id,
                attendanceDate,
              },
            },

            select: attendanceSelect,
          });

          if (existing && existing.status !== 'ABSENT') {
            return {
              repeated: true,
              convertedFromAbsence: false,
              message: 'El estudiante ya registró su asistencia.',
              attendance: this.serialize(existing),
            };
          }

          if (existing?.recovery?.status === 'COMPLETED') {
            throw new ConflictException('Esta falta ya fue recuperada.');
          }

          const enrollments = await tx.enrollment.findMany({
            where: {
              studentId: student.id,
              status: 'ACTIVE',

              startDate: {
                lte: attendanceDate,
              },

              endDate: {
                gte: attendanceDate,
              },
            },

            take: 2,

            select: {
              id: true,
              cycleGroupId: true,
              shiftId: true,
              modality: true,

              cycle: {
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
              },

              shift: {
                select: {
                  id: true,
                  isActive: true,
                  earlyEntryTime: true,
                  startTime: true,
                  endTime: true,
                  toleranceMinutes: true,
                },
              },

              cycleGroup: {
                select: {
                  id: true,
                  shiftId: true,
                  earlyEntryTime: true,
                  entryTime: true,
                  exitTime: true,
                  toleranceMinutes: true,
                  isActive: true,
                  modality: true,

                  shift: {
                    select: {
                      id: true,
                      isActive: true,
                      earlyEntryTime: true,
                      startTime: true,
                      endTime: true,
                      toleranceMinutes: true,
                    },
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
                },
              },
            },
          });

          if (enrollments.length === 0) {
            throw new ConflictException('El estudiante no tiene una matrícula vigente.');
          }

          if (enrollments.length > 1) {
            throw new ConflictException(
              'El estudiante tiene más de una matrícula vigente. Revisa sus matrículas.',
            );
          }

          const enrollment = enrollments[0];
          const cycle = enrollment.cycle;
          const period = cycle.academicPeriod;
          const group = enrollment.cycleGroup;

          if (
            cycle.status !== 'ACTIVE' ||
            cycle.startDate > attendanceDate ||
            cycle.endDate < attendanceDate
          ) {
            throw new ConflictException('El ciclo académico no está vigente.');
          }

          if (
            period.status !== 'ACTIVE' ||
            period.startDate > attendanceDate ||
            period.endDate < attendanceDate
          ) {
            throw new ConflictException('El periodo académico no está vigente.');
          }

          if (group && !group.isActive) {
            throw new ConflictException('El grupo de matrícula está inactivo.');
          }

          const modality = enrollment.modality ?? group?.modality;

          if (modality === 'VIRTUAL') {
            throw new ConflictException(
              'Utiliza el pase de lista para registrar asistencia virtual.',
            );
          }

          if (existing && existing.enrollmentId !== enrollment.id) {
            throw new ConflictException(
              'La falta pertenece a otra matrícula. Requiere revisión manual.',
            );
          }

          const calendarEvents = await tx.academicCalendar.findMany({
            where: {
              academicPeriodId: cycle.academicPeriodId,
              eventDate: attendanceDate,
              isActive: true,

              OR: [{ cycleId: null }, { cycleId: cycle.id }],
            },

            select: {
              cycleId: true,
              title: true,
              requiresAttendance: true,
            },
          });

          const cycleEvents = calendarEvents.filter((event) => event.cycleId === cycle.id);

          const applicableEvents = cycleEvents.length > 0 ? cycleEvents : calendarEvents;

          const blockedEvent = applicableEvents.find((event) => !event.requiresAttendance);

          if (blockedEvent) {
            throw new ConflictException(
              `No corresponde registrar asistencia: ${blockedEvent.title}.`,
            );
          }

          const specialClass = applicableEvents.some((event) => event.requiresAttendance);

          if (!cycle.attendanceDays.includes(dayOfWeek) && !specialClass) {
            throw new ConflictException('Hoy no corresponde asistir a clases.');
          }

          const shift = enrollment.shift ?? group?.shift ?? null;

          if (!shift || !shift.isActive) {
            throw new ConflictException('El turno de matrícula no está disponible.');
          }

          if (group?.shiftId && group.shiftId !== shift.id) {
            throw new ConflictException('El turno de matrícula no coincide con el grupo asignado.');
          }

          const specificSchedule = group?.schedules[0] ?? null;

          const currentSchedule = resolveAttendanceSchedule(specificSchedule, group, shift);

          if (
            existing &&
            (!existing.scheduledEarlyEntryTime ||
              !existing.scheduledEntryTime ||
              !existing.scheduledExitTime ||
              existing.appliedToleranceMinutes === null ||
              existing.actualShiftId === null)
          ) {
            throw new ConflictException(
              'La falta no tiene un horario histórico completo. Requiere revisión manual.',
            );
          }

          const schedule = validateAttendanceSchedule(
            existing
              ? {
                  earlyEntryTime: existing.scheduledEarlyEntryTime,

                  entryTime: existing.scheduledEntryTime,

                  exitTime: existing.scheduledExitTime,

                  toleranceMinutes: existing.appliedToleranceMinutes!,
                }
              : currentSchedule,
          );

          const window = evaluateAttendanceWindow(entryAt, schedule);

          if (window === 'BEFORE_WINDOW') {
            throw new ConflictException(
              `La entrada está permitida desde las ${formatAttendanceTime(
                schedule.earlyEntryTime,
              )}.`,
            );
          }

          if (window === 'AFTER_WINDOW') {
            throw new ConflictException(
              'El turno habitual ya finalizó. Si corresponde, registra una recuperación.',
            );
          }

          if (existing && window !== 'LATE') {
            throw new ConflictException(
              'Existe una falta anterior al límite de tolerancia. Requiere revisión manual.',
            );
          }

          const recoveryWindows = await loadRecoveryWindows(tx, [student.id], attendanceDate);

          // La recuperación de esta misma falta se cancela al registrar la entrada habitual.
          const excludedRecoveryId =
            existing?.recovery?.status === 'PLANNED' ? existing.recovery.id : undefined;

          if (
            hasRecoveryConflict(
              recoveryWindows.get(student.id) ?? [],
              schedule.entryTime,
              schedule.exitTime,
              excludedRecoveryId,
            )
          ) {
            throw new ConflictException('Existe una recuperación superpuesta al turno habitual.');
          }

          const actualShiftId = existing?.actualShiftId ?? shift.id;

          if (existing?.recovery?.status === 'PLANNED') {
            const recovery = existing.recovery;

            await tx.attendanceRecovery.update({
              where: {
                id: recovery.id,
              },

              data: {
                status: 'CANCELLED',
                cancellationReason: 'El estudiante registró su entrada al turno habitual.',
                cancelledAt: entryAt,
                cancelledBy: userId,
              },
            });

            await this.audit.log(
              {
                module: 'ATTENDANCE',
                action: 'CANCEL',
                entity: 'AttendanceRecovery',
                entityId: recovery.id,

                previousData: {
                  status: recovery.status,
                },

                newData: {
                  status: 'CANCELLED',
                  cancellationReason: 'Ingreso al turno habitual.',
                },

                description: 'Cancelación de recuperación por ingreso al turno habitual.',

                performedBy: userId,
              },
              tx,
            );
          }

          const attendanceData = {
            studentId: student.id,
            enrollmentId: enrollment.id,
            actualShiftId,
            attendanceDate,
            entryAt,
            status: window,

            registrationMethod: dto.registrationMethod,

            scheduledEarlyEntryTime: schedule.earlyEntryTime,

            scheduledEntryTime: schedule.entryTime,

            scheduledExitTime: schedule.exitTime,

            appliedToleranceMinutes: schedule.toleranceMinutes,

            isRecovery: false,
            isJustified: false,
            justification: null,
            justifiedAt: null,
            justifiedBy: null,

            observations: dto.observations?.trim() || existing?.observations || null,

            registeredBy: userId,
          } satisfies Prisma.AttendanceUncheckedCreateInput;

          const attendance = existing
            ? await tx.attendance.update({
                where: {
                  id: existing.id,
                },

                data: attendanceData,
                select: attendanceSelect,
              })
            : await tx.attendance.create({
                data: attendanceData,
                select: attendanceSelect,
              });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: existing ? 'UPDATE' : 'CREATE',
              entity: 'Attendance',
              entityId: attendance.id,

              previousData: existing
                ? {
                    status: existing.status,
                    registrationMethod: existing.registrationMethod,
                    isJustified: existing.isJustified,
                    justification: existing.justification,
                    justifiedAt: existing.justifiedAt?.toISOString() ?? null,
                    justifiedBy: existing.justifiedBy,
                    observations: existing.observations,
                  }
                : undefined,

              newData: {
                studentId: student.id,
                enrollmentId: enrollment.id,

                attendanceDate: formatDateOnly(attendanceDate),

                entryAt: entryAt.toISOString(),
                status: window,
                actualShiftId,

                scheduledEarlyEntryTime: formatAttendanceTime(schedule.earlyEntryTime),

                scheduledEntryTime: formatAttendanceTime(schedule.entryTime),

                scheduledExitTime: formatAttendanceTime(schedule.exitTime),

                appliedToleranceMinutes: schedule.toleranceMinutes,

                registrationMethod: dto.registrationMethod,

                convertedFromAbsence: existing !== null,
              },

              description: existing
                ? `Conversión de falta a tardanza de ${studentCode}`
                : `Registro de asistencia de ${studentCode}`,

              performedBy: userId,
            },
            tx,
          );

          return {
            repeated: false,
            convertedFromAbsence: existing !== null,

            message: existing
              ? 'Falta actualizada a tardanza.'
              : window === 'LATE'
                ? 'Tardanza registrada.'
                : 'Asistencia registrada.',

            attendance: this.serialize(attendance),
          };
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2002' || error.code === 'P2034')
      ) {
        const existing = await this.prisma.attendance.findFirst({
          where: {
            attendanceDate,

            student: {
              code: studentCode,
            },
          },

          select: attendanceSelect,
        });

        if (existing && existing.status !== 'ABSENT') {
          return {
            repeated: true,
            convertedFromAbsence: false,
            message: 'El estudiante ya registró su asistencia.',
            attendance: this.serialize(existing),
          };
        }

        throw new ConflictException(
          'El registro cambió durante la operación. Vuelve a intentarlo.',
        );
      }

      throw error;
    }
  }

  async findAll(dto: QueryAttendanceDto) {
    const attendanceDate = dto.date ? parseDateOnly(dto.date) : todayDateOnly();

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const where: Prisma.AttendanceWhereInput = {
      attendanceDate,
    };

    if (dto.status && dto.status !== AttendanceFilter.ALL) {
      where.status = dto.status;
    }

    if (dto.academicPeriodId || dto.cycleId || dto.cycleGroupId) {
      where.enrollment = {
        ...(dto.cycleId ? { cycleId: dto.cycleId } : {}),

        ...(dto.cycleGroupId ? { cycleGroupId: dto.cycleGroupId } : {}),

        ...(dto.academicPeriodId
          ? {
              cycle: {
                academicPeriodId: dto.academicPeriodId,
              },
            }
          : {}),
      };
    }

    if (dto.search?.trim()) {
      const terms = dto.search.trim().split(/\s+/);

      where.AND = terms.map((term) => ({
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
      }));
    }

    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.attendance.findMany({
          where,
          select: attendanceSelect,

          orderBy: [
            {
              entryAt: {
                sort: 'desc',
                nulls: 'last',
              },
            },
            {
              id: 'desc',
            },
          ],

          skip: (page - 1) * limit,
          take: limit,
        }),

        this.prisma.attendance.count({
          where,
        }),
      ],

      {
        isolationLevel: 'RepeatableRead',
      },
    );

    const totalPages = Math.ceil(total / limit);

    return {
      date: formatDateOnly(attendanceDate),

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

  private serialize(attendance: AttendanceRecord) {
    const recovery = attendance.recovery;

    const displayStatus =
      attendance.status === 'ABSENT' && recovery?.status === 'COMPLETED'
        ? 'RECOVERED'
        : attendance.status === 'ABSENT' && attendance.isJustified
          ? 'JUSTIFIED_ABSENT'
          : attendance.status === 'LATE' && attendance.isJustified
            ? 'JUSTIFIED_LATE'
            : attendance.status;

    return {
      ...attendance,

      displayStatus,

      attendanceDate: formatDateOnly(attendance.attendanceDate),

      entryAt: attendance.entryAt?.toISOString() ?? null,

      scheduledEarlyEntryTime: formatAttendanceTime(attendance.scheduledEarlyEntryTime),

      scheduledEntryTime: formatAttendanceTime(attendance.scheduledEntryTime),

      scheduledExitTime: formatAttendanceTime(attendance.scheduledExitTime),

      justifiedAt: attendance.justifiedAt?.toISOString() ?? null,

      recovery: recovery
        ? {
            ...recovery,

            recoveryDate: formatDateOnly(recovery.recoveryDate),

            entryAt: recovery.entryAt?.toISOString() ?? null,
          }
        : null,
    };
  }
}
