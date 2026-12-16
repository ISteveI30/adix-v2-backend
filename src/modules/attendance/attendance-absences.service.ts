import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { formatDateOnly } from '../../common/utils/date.util';

import {
  getAttendanceDate,
  getIsoWeekday,
  getLimaTimeSeconds,
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
} from './attendance-time.util';

import { hasRecoveryConflict, loadRecoveryWindows } from './attendance-recovery-conflict.util';

const shiftSelect = {
  id: true,
  isActive: true,
  earlyEntryTime: true,
  startTime: true,
  endTime: true,
  toleranceMinutes: true,
} satisfies Prisma.ShiftSelect;

@Injectable()
export class AttendanceAbsencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async reconcileToday(userId: string) {
    const now = new Date();
    const date = getAttendanceDate(now);
    const dayOfWeek = getIsoWeekday(date);
    const currentSeconds = getLimaTimeSeconds(now);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const enrollments = await tx.enrollment.findMany({
            where: {
              status: 'ACTIVE',

              startDate: {
                lte: date,
              },

              endDate: {
                gte: date,
              },

              student: {
                isActive: true,
              },

              cycle: {
                status: 'ACTIVE',

                startDate: {
                  lte: date,
                },

                endDate: {
                  gte: date,
                },

                academicPeriod: {
                  status: 'ACTIVE',

                  startDate: {
                    lte: date,
                  },

                  endDate: {
                    gte: date,
                  },
                },
              },
            },

            select: {
              id: true,
              studentId: true,
              cycleId: true,
              shiftId: true,
              modality: true,

              student: {
                select: {
                  code: true,
                  firstNames: true,
                  lastNames: true,
                },
              },

              cycle: {
                select: {
                  academicPeriodId: true,
                  attendanceDays: true,
                },
              },

              shift: {
                select: shiftSelect,
              },

              cycleGroup: {
                select: {
                  id: true,
                  shiftId: true,
                  modality: true,
                  isActive: true,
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
                },
              },
            },
          });

          if (enrollments.length === 0) {
            return {
              date: formatDateOnly(date),
              evaluated: 0,
              generated: 0,
              alreadyRegistered: 0,
              waiting: 0,
              virtual: 0,
              noClass: 0,
              configurationErrors: [],
            };
          }

          const periodIds = [
            ...new Set(enrollments.map((enrollment) => enrollment.cycle.academicPeriodId)),
          ];

          const studentIds = [...new Set(enrollments.map((enrollment) => enrollment.studentId))];

          const calendarEvents = await tx.academicCalendar.findMany({
            where: {
              academicPeriodId: {
                in: periodIds,
              },

              eventDate: date,
              isActive: true,
            },

            select: {
              academicPeriodId: true,
              cycleId: true,
              requiresAttendance: true,
            },
          });

          const attendances = await tx.attendance.findMany({
            where: {
              attendanceDate: date,

              studentId: {
                in: studentIds,
              },
            },

            select: {
              studentId: true,
            },
          });

          const recoveryWindows = await loadRecoveryWindows(tx, studentIds, date);

          const registeredStudents = new Set(attendances.map((attendance) => attendance.studentId));

          const enrollmentCounts = new Map<number, number>();

          for (const enrollment of enrollments) {
            enrollmentCounts.set(
              enrollment.studentId,
              (enrollmentCounts.get(enrollment.studentId) ?? 0) + 1,
            );
          }

          type CalendarEvent = (typeof calendarEvents)[number];

          const generalEvents = new Map<number, CalendarEvent[]>();

          const cycleEvents = new Map<number, CalendarEvent[]>();

          for (const event of calendarEvents) {
            const events = event.cycleId === null ? generalEvents : cycleEvents;

            const key = event.cycleId ?? event.academicPeriodId;

            const current = events.get(key) ?? [];

            current.push(event);

            events.set(key, current);
          }

          const pending: Prisma.AttendanceCreateManyInput[] = [];

          const configurationErrors: {
            studentId: number;
            enrollmentId: number;
            studentCode: string;
            message: string;
          }[] = [];

          let alreadyRegistered = 0;
          let waiting = 0;
          let virtual = 0;
          let noClass = 0;

          const evaluatedStudents = new Set<number>();

          for (const enrollment of enrollments) {
            const studentId = enrollment.studentId;

            if (evaluatedStudents.has(studentId)) {
              continue;
            }

            evaluatedStudents.add(studentId);

            if (registeredStudents.has(studentId)) {
              alreadyRegistered++;

              continue;
            }

            const addError = (message: string) => {
              configurationErrors.push({
                studentId,
                enrollmentId: enrollment.id,
                studentCode: enrollment.student.code,
                message,
              });
            };

            if ((enrollmentCounts.get(studentId) ?? 0) > 1) {
              addError('El estudiante tiene más de una matrícula vigente.');

              continue;
            }

            const group = enrollment.cycleGroup;

            const modality = enrollment.modality ?? group?.modality;

            if (modality === 'VIRTUAL') {
              virtual++;

              continue;
            }

            const events =
              cycleEvents.get(enrollment.cycleId) ??
              generalEvents.get(enrollment.cycle.academicPeriodId) ??
              [];

            const suspended = events.some((event) => !event.requiresAttendance);

            if (suspended) {
              noClass++;

              continue;
            }

            const specialClass = events.some((event) => event.requiresAttendance);

            if (!specialClass && !enrollment.cycle.attendanceDays.includes(dayOfWeek)) {
              noClass++;

              continue;
            }

            if (group && !group.isActive) {
              addError('El grupo de matrícula está inactivo.');

              continue;
            }

            const shift = enrollment.shift ?? group?.shift ?? null;

            if (!shift || !shift.isActive) {
              addError('El turno de matrícula no está disponible.');

              continue;
            }

            if (group?.shiftId && group.shiftId !== shift.id) {
              addError('El turno no coincide con el grupo asignado.');

              continue;
            }

            const specific = group?.schedules[0] ?? null;

            const resolved = resolveAttendanceSchedule(specific, group, shift);

            let schedule: ReturnType<typeof validateAttendanceSchedule>;

            try {
              schedule = validateAttendanceSchedule(resolved);
            } catch (error) {
              if (!(error instanceof BadRequestException)) {
                throw error;
              }

              addError(error.message);

              continue;
            }

            if (currentSeconds <= schedule.deadlineSeconds) {
              waiting++;

              continue;
            }

            if (
              hasRecoveryConflict(
                recoveryWindows.get(studentId) ?? [],
                schedule.entryTime,
                schedule.exitTime,
              )
            ) {
              addError('Existe una recuperación superpuesta al turno habitual. Requiere revisión.');

              continue;
            }

            pending.push({
              studentId,
              enrollmentId: enrollment.id,
              actualShiftId: shift.id,

              attendanceDate: date,
              entryAt: null,

              status: 'ABSENT',
              registrationMethod: 'SYSTEM',

              scheduledEarlyEntryTime: schedule.earlyEntryTime,

              scheduledEntryTime: schedule.entryTime,

              scheduledExitTime: schedule.exitTime,

              appliedToleranceMinutes: schedule.toleranceMinutes,

              isRecovery: false,
              isJustified: false,

              registeredBy: userId,
            });
          }

          let generated = 0;

          if (pending.length > 0) {
            const result = await tx.attendance.createMany({
              data: pending,
              skipDuplicates: true,
            });

            generated = result.count;
          }

          if (generated > 0) {
            await this.auditService.log(
              {
                module: 'ATTENDANCE',
                action: 'BULK_UPDATE',
                entity: 'attendances',

                newData: {
                  date: formatDateOnly(date),
                  evaluated: studentIds.length,
                  generated,
                  attempted: pending.length,
                },

                description: 'Generación automática de faltas por tolerancia vencida.',

                performedBy: userId,
              },
              tx,
            );
          }

          return {
            date: formatDateOnly(date),
            evaluated: studentIds.length,
            generated,
            alreadyRegistered,
            waiting,
            virtual,
            noClass,
            configurationErrors,
          };
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 15000,
        },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException(
          'Las asistencias cambiaron durante la conciliación. Vuelve a intentarlo.',
        );
      }

      throw error;
    }
  }
}
