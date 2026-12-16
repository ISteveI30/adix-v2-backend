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
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
  formatAttendanceTime,
} from './attendance-time.util';

import { resolveCalendarAttendance } from './academic-calendar.util';

import { schedulesOverlap } from './attendance-recovery-overlap.util';

import {
  validateHistoricalStability,
  resolveRegularizationEntry,
} from './attendance-regularization.util';

import { validateReconciliationRange } from './attendance-reconciliation.util';

import { SaveAttendanceRegularizationDto } from './dto/attendance-regularization.dto';

@Injectable()
export class AttendanceRegularizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async save(dto: SaveAttendanceRegularizationDto, userId: string) {
    const reason = dto.reason.trim();

    if (reason.length < 3 || reason.length > 1000) {
      throw new BadRequestException('Ingresa un motivo de regularización válido.');
    }

    if (dto.items.length === 0 || dto.items.length > 100) {
      throw new BadRequestException('Selecciona entre 1 y 100 asistencias.');
    }

    const enrollmentIds = dto.items.map((item) => item.enrollmentId);

    if (new Set(enrollmentIds).size !== enrollmentIds.length) {
      throw new BadRequestException('Existen matrículas duplicadas en la solicitud.');
    }

    const date = parseDateOnly(dto.date);

    const today = getAttendanceDate(new Date());
    const weekday = getIsoWeekday(date);

    if (date >= today) {
      throw new BadRequestException('Solo se pueden regularizar fechas anteriores al día actual.');
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const setting = await tx.setting.findUnique({
            where: {
              key: 'attendance_control_start_date',
            },

            select: {
              value: true,
            },
          });

          if (!setting || typeof setting.value !== 'string') {
            throw new ConflictException('Configura la fecha de inicio del control de asistencia.');
          }

          validateReconciliationRange(dto.date, dto.date, setting.value, today);

          const enrollments = await tx.enrollment.findMany({
            where: {
              id: {
                in: enrollmentIds,
              },
            },

            select: {
              id: true,
              studentId: true,
              cycleId: true,
              cycleGroupId: true,
              shiftId: true,
              modality: true,

              enrollmentDate: true,
              startDate: true,
              endDate: true,
              closedDate: true,
              status: true,

              createdAt: true,
              updatedAt: true,

              student: {
                select: {
                  code: true,
                  isActive: true,
                  createdAt: true,
                  updatedAt: true,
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
                  createdAt: true,
                  updatedAt: true,

                  academicPeriod: {
                    select: {
                      id: true,
                      status: true,
                      startDate: true,
                      endDate: true,
                      createdAt: true,
                      updatedAt: true,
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
                  createdAt: true,
                  updatedAt: true,
                },
              },

              cycleGroup: {
                select: {
                  id: true,
                  shiftId: true,
                  isActive: true,
                  modality: true,
                  earlyEntryTime: true,
                  entryTime: true,
                  exitTime: true,
                  toleranceMinutes: true,
                  createdAt: true,
                  updatedAt: true,

                  shift: {
                    select: {
                      id: true,
                      isActive: true,
                      earlyEntryTime: true,
                      startTime: true,
                      endTime: true,
                      toleranceMinutes: true,
                      createdAt: true,
                      updatedAt: true,
                    },
                  },

                  schedules: {
                    where: {
                      dayOfWeek: weekday,
                    },

                    select: {
                      earlyEntryTime: true,
                      entryTime: true,
                      exitTime: true,
                      toleranceMinutes: true,
                      createdAt: true,
                      updatedAt: true,
                    },
                  },
                },
              },
            },
          });

          if (enrollments.length !== enrollmentIds.length) {
            throw new NotFoundException('Una o más matrículas no existen.');
          }

          const studentIds = enrollments.map((enrollment) => enrollment.studentId);

          if (new Set(studentIds).size !== studentIds.length) {
            throw new ConflictException(
              'Un estudiante aparece en más de una matrícula seleccionada.',
            );
          }

          const periodIds = [
            ...new Set(enrollments.map((enrollment) => enrollment.cycle.academicPeriodId)),
          ];

          const existing = await tx.attendance.findMany({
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

          if (existing.length > 0) {
            throw new ConflictException(
              'Uno o más estudiantes ya tienen asistencia registrada para esta fecha.',
            );
          }

          const possibleEnrollments = await tx.enrollment.findMany({
            where: {
              studentId: {
                in: studentIds,
              },

              enrollmentDate: {
                lte: date,
              },

              startDate: {
                lte: date,
              },

              endDate: {
                gte: date,
              },

              OR: [
                { closedDate: null },

                {
                  closedDate: {
                    gte: date,
                  },
                },
              ],
            },

            select: {
              id: true,
              studentId: true,
            },
          });

          const enrollmentCounts = new Map<number, number>();

          for (const enrollment of possibleEnrollments) {
            const count = enrollmentCounts.get(enrollment.studentId) ?? 0;

            enrollmentCounts.set(enrollment.studentId, count + 1);
          }

          const calendarEvents = await tx.academicCalendar.findMany({
            where: {
              academicPeriodId: {
                in: periodIds,
              },

              eventDate: date,
            },

            select: {
              academicPeriodId: true,
              cycleId: true,
              isActive: true,
              requiresAttendance: true,
              createdAt: true,
              updatedAt: true,
            },
          });

          const recoveries = await tx.attendanceRecovery.findMany({
            where: {
              recoveryDate: date,

              status: {
                in: ['PLANNED', 'COMPLETED'],
              },

              attendance: {
                studentId: {
                  in: studentIds,
                },
              },
            },

            select: {
              scheduledEntryTime: true,
              scheduledExitTime: true,

              attendance: {
                select: {
                  studentId: true,
                },
              },
            },
          });

          const recoveriesByStudent = new Map<number, (typeof recoveries)[number][]>();

          for (const recovery of recoveries) {
            const studentId = recovery.attendance.studentId;

            const records = recoveriesByStudent.get(studentId) ?? [];

            records.push(recovery);

            recoveriesByStudent.set(studentId, records);
          }

          const enrollmentMap = new Map(
            enrollments.map((enrollment) => [enrollment.id, enrollment]),
          );

          const records: Prisma.AttendanceCreateManyInput[] = [];

          for (const item of dto.items) {
            const enrollment = enrollmentMap.get(item.enrollmentId);

            if (!enrollment) {
              throw new NotFoundException('La matrícula no existe.');
            }

            const code = enrollment.student.code;
            const cycle = enrollment.cycle;
            const period = cycle.academicPeriod;
            const group = enrollment.cycleGroup;

            const shift = enrollment.shift ?? group?.shift ?? null;

            const specificSchedule = group?.schedules[0] ?? null;

            if (enrollmentCounts.get(enrollment.studentId) !== 1) {
              throw new ConflictException(
                `${code}: la asignación histórica de matrícula no es única.`,
              );
            }

            if (enrollment.status !== 'ACTIVE' || !enrollment.student.isActive) {
              throw new ConflictException(`${code}: la matrícula o el estudiante está inactivo.`);
            }

            if (cycle.status !== 'ACTIVE' || period.status !== 'ACTIVE') {
              throw new ConflictException(
                `${code}: el ciclo o periodo requiere revisión histórica.`,
              );
            }

            if (
              date < enrollment.enrollmentDate ||
              date < enrollment.startDate ||
              date > enrollment.endDate ||
              (enrollment.closedDate && date > enrollment.closedDate)
            ) {
              throw new ConflictException(`${code}: la fecha está fuera de la matrícula.`);
            }

            if (
              date < cycle.startDate ||
              date > cycle.endDate ||
              date < period.startDate ||
              date > period.endDate
            ) {
              throw new ConflictException(`${code}: la fecha está fuera del ciclo o periodo.`);
            }

            if (group && !group.isActive) {
              throw new ConflictException(`${code}: el grupo está inactivo.`);
            }

            if (shift && !shift.isActive) {
              throw new ConflictException(`${code}: el turno está inactivo.`);
            }

            if (group?.shiftId && enrollment.shiftId && group.shiftId !== enrollment.shiftId) {
              throw new ConflictException(
                `${code}: existen inconsistencias en la asignación del turno.`,
              );
            }

            const applicableEvents = calendarEvents.filter(
              (event) =>
                event.academicPeriodId === cycle.academicPeriodId &&
                (event.cycleId === null || event.cycleId === cycle.id),
            );

            validateHistoricalStability(date, [
              {
                name: `${code}: estudiante`,
                ...enrollment.student,
              },
              {
                name: `${code}: matrícula`,
                ...enrollment,
              },
              {
                name: `${code}: ciclo`,
                createdAt: cycle.createdAt,
                updatedAt: cycle.updatedAt,
              },
              {
                name: `${code}: periodo`,
                ...period,
              },
              {
                name: `${code}: grupo`,
                createdAt: group?.createdAt,
                updatedAt: group?.updatedAt,
              },
              {
                name: `${code}: turno`,
                createdAt: shift?.createdAt,
                updatedAt: shift?.updatedAt,
              },
              {
                name: `${code}: horario`,
                createdAt: specificSchedule?.createdAt,
                updatedAt: specificSchedule?.updatedAt,
              },

              ...applicableEvents.map((event) => ({
                name: `${code}: calendario`,
                createdAt: event.createdAt,
                updatedAt: event.updatedAt,
              })),
            ]);

            const requiresAttendance = resolveCalendarAttendance(
              cycle.id,
              cycle.attendanceDays,
              weekday,
              applicableEvents.filter((event) => event.isActive),
            );

            if (!requiresAttendance) {
              throw new ConflictException(`${code}: la fecha no requiere asistencia.`);
            }

            const modality = enrollment.modality ?? group?.modality ?? null;

            if (!modality) {
              throw new ConflictException(`${code}: la modalidad no está configurada.`);
            }

            const entryAt = resolveRegularizationEntry(date, item.status, item.entryTime);

            const studentRecoveries = recoveriesByStudent.get(enrollment.studentId) ?? [];

            let schedule: ReturnType<typeof validateAttendanceSchedule> | null = null;

            if (modality !== 'VIRTUAL') {
              if (!shift) {
                throw new ConflictException(`${code}: no existe un turno verificable.`);
              }

              schedule = validateAttendanceSchedule(
                resolveAttendanceSchedule(specificSchedule, group, shift),
              );
            }

            for (const recovery of studentRecoveries) {
              if (!schedule || !recovery.scheduledEntryTime || !recovery.scheduledExitTime) {
                throw new ConflictException(
                  `${code}: existe una recuperación cuyo horario requiere revisión.`,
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
                  `${code}: el horario se superpone con una recuperación.`,
                );
              }
            }

            records.push({
              studentId: enrollment.studentId,
              enrollmentId: enrollment.id,

              actualShiftId: shift?.id ?? null,

              attendanceDate: date,
              entryAt,
              status: item.status,

              registrationMethod: 'MANUAL',

              scheduledEarlyEntryTime: schedule?.earlyEntryTime ?? null,

              scheduledEntryTime: schedule?.entryTime ?? null,

              scheduledExitTime: schedule?.exitTime ?? null,

              appliedToleranceMinutes: schedule?.toleranceMinutes ?? null,

              isRecovery: false,
              isJustified: false,

              observations: item.observations?.trim() || null,

              registeredBy: userId,
            });
          }

          const saved = await tx.attendance.createManyAndReturn({
            data: records,

            select: {
              id: true,
              studentId: true,
              enrollmentId: true,
              attendanceDate: true,
              actualShiftId: true,
              status: true,
              entryAt: true,
              registrationMethod: true,
              scheduledEarlyEntryTime: true,
              scheduledEntryTime: true,
              scheduledExitTime: true,
              appliedToleranceMinutes: true,
              observations: true,
            },
          });

          if (saved.length !== records.length) {
            throw new ConflictException('No se pudieron registrar todas las asistencias.');
          }

          const result = saved.map((attendance) => ({
            id: attendance.id,
            studentId: attendance.studentId,
            enrollmentId: attendance.enrollmentId,
            actualShiftId: attendance.actualShiftId,

            attendanceDate: formatDateOnly(attendance.attendanceDate),

            status: attendance.status,

            entryAt: attendance.entryAt?.toISOString() ?? null,

            registrationMethod: attendance.registrationMethod,

            scheduledEarlyEntryTime: formatAttendanceTime(attendance.scheduledEarlyEntryTime),

            scheduledEntryTime: formatAttendanceTime(attendance.scheduledEntryTime),

            scheduledExitTime: formatAttendanceTime(attendance.scheduledExitTime),

            appliedToleranceMinutes: attendance.appliedToleranceMinutes,

            observations: attendance.observations,
          }));

          const single = result.length === 1;

          await this.audit.log(
            {
              module: 'ATTENDANCE',

              action: single ? 'CREATE' : 'BULK_UPDATE',

              entity: 'Attendance',

              entityId: single ? result[0].id : undefined,

              newData: {
                regularization: true,
                reason,
                attendanceDate: formatDateOnly(date),

                total: result.length,
                records: result,
              },

              description: `Regularización histórica: ${reason}`,

              performedBy: userId,
            },
            tx,
          );

          return {
            date: formatDateOnly(date),
            created: result.length,
            data: result,
          };
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 15000,
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2002' || error.code === 'P2034')
      ) {
        throw new ConflictException(
          'Las asistencias o sus datos relacionados cambiaron durante la operación. Actualiza la consulta.',
        );
      }

      throw error;
    }
  }
}
