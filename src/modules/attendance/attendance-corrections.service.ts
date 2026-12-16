import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { formatDateOnly } from '../../common/utils/date.util';

import { formatAttendanceTime, getAttendanceDate } from './attendance-time.util';

import { schedulesOverlap } from './attendance-recovery-overlap.util';

import { CorrectAttendanceDto } from './dto/attendance-correction.dto';

const correctionSelect = {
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
  registeredBy: true,

  createdAt: true,
  updatedAt: true,

  recovery: {
    select: {
      id: true,
      status: true,
      recoveryDate: true,
      observations: true,
      cancellationReason: true,
      cancelledAt: true,
      cancelledBy: true,
    },
  },

  student: {
    select: {
      id: true,
      code: true,
      firstNames: true,
      lastNames: true,
    },
  },
} satisfies Prisma.AttendanceSelect;

type CorrectionRecord = Prisma.AttendanceGetPayload<{
  select: typeof correctionSelect;
}>;

@Injectable()
export class AttendanceCorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async correct(id: number, dto: CorrectAttendanceDto, userId: string) {
    const reason = dto.reason.trim();

    if (reason.length < 3 || reason.length > 1000) {
      throw new BadRequestException('Ingresa un motivo de corrección válido.');
    }

    if (dto.status === 'ABSENT' && dto.entryTime != null) {
      throw new BadRequestException('Una falta no puede tener hora de ingreso.');
    }

    if (dto.status !== 'ABSENT' && !dto.entryTime) {
      throw new BadRequestException('Ingresa la hora de asistencia.');
    }

    const now = new Date();
    const today = getAttendanceDate(now);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.attendance.findUnique({
            where: { id },
            select: correctionSelect,
          });

          if (!current) {
            throw new NotFoundException('La asistencia no existe.');
          }

          if (current.attendanceDate > today) {
            throw new ConflictException('No se puede corregir una asistencia futura.');
          }

          if (current.isRecovery) {
            throw new ConflictException('Este registro corresponde a una recuperación.');
          }

          if (current.recovery?.status === 'COMPLETED') {
            throw new ConflictException('No se puede corregir una falta recuperada.');
          }

          const entryAt =
            dto.status === 'ABSENT'
              ? null
              : this.parseEntryTime(current.attendanceDate, dto.entryTime!);

          if (entryAt && entryAt > now) {
            throw new BadRequestException('La hora de ingreso no puede ser futura.');
          }

          const observations =
            dto.observations !== undefined
              ? dto.observations?.trim() || null
              : current.observations;

          const statusChanged = current.status !== dto.status;

          const entryChanged =
            (current.entryAt?.getTime() ?? null) !== (entryAt?.getTime() ?? null);

          const observationsChanged = current.observations !== observations;

          if (!statusChanged && !entryChanged && !observationsChanged) {
            return {
              ...this.serialize(current),
              corrected: false,
            };
          }

          if (dto.status !== 'ABSENT') {
            await this.validateRecoveryOverlap(tx, current);
          }

          if (current.recovery?.status === 'PLANNED' && dto.status !== 'ABSENT') {
            const recovery = current.recovery;

            const cancellationReason = `Cancelación automática por corrección de la falta: ${reason}`;

            const cancelled = await tx.attendanceRecovery.update({
              where: {
                id: recovery.id,
              },

              data: {
                status: 'CANCELLED',
                cancellationReason,
                cancelledAt: now,
                cancelledBy: userId,
              },

              select: {
                id: true,
                status: true,
                cancellationReason: true,
                cancelledAt: true,
                cancelledBy: true,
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

                  cancellationReason: recovery.cancellationReason,

                  cancelledAt: recovery.cancelledAt?.toISOString() ?? null,

                  cancelledBy: recovery.cancelledBy,
                },

                newData: {
                  status: cancelled.status,

                  cancellationReason: cancelled.cancellationReason,

                  cancelledAt: cancelled.cancelledAt?.toISOString() ?? null,

                  cancelledBy: cancelled.cancelledBy,
                },

                description: cancellationReason,
                performedBy: userId,
              },
              tx,
            );
          }

          const saved = await tx.attendance.update({
            where: { id },

            data: {
              status: dto.status,
              entryAt,
              observations,

              registrationMethod: 'MANUAL',
              registeredBy: userId,

              ...(statusChanged
                ? {
                    isJustified: false,
                    justification: null,
                    justifiedAt: null,
                    justifiedBy: null,
                  }
                : {}),
            },

            select: correctionSelect,
          });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: 'ADJUST',
              entity: 'Attendance',
              entityId: id,

              previousData: this.snapshot(current),

              newData: {
                ...this.snapshot(saved),
                correctionReason: reason,
              },

              description: `Corrección de asistencia: ${reason}`,

              performedBy: userId,
            },
            tx,
          );

          return {
            ...this.serialize(saved),
            corrected: true,
          };
        },

        {
          isolationLevel: 'Serializable',
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException(
          'La asistencia cambió durante la operación. Actualiza la información.',
        );
      }

      throw error;
    }
  }

  private parseEntryTime(attendanceDate: Date, entryTime: string): Date {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(entryTime)) {
      throw new BadRequestException('La hora de ingreso no es válida.');
    }

    const date = formatDateOnly(attendanceDate);

    const entryAt = new Date(`${date}T${entryTime}:00-05:00`);

    if (Number.isNaN(entryAt.getTime())) {
      throw new BadRequestException('La fecha y hora de ingreso no son válidas.');
    }

    return entryAt;
  }

  private async validateRecoveryOverlap(tx: Prisma.TransactionClient, current: CorrectionRecord) {
    const recoveries = await tx.attendanceRecovery.findMany({
      where: {
        recoveryDate: current.attendanceDate,

        status: {
          in: ['PLANNED', 'COMPLETED'],
        },

        attendance: {
          studentId: current.studentId,
        },

        attendanceId: {
          not: current.id,
        },
      },

      select: {
        id: true,
        scheduledEntryTime: true,
        scheduledExitTime: true,
      },
    });

    if (recoveries.length === 0) {
      return;
    }

    if (!current.scheduledEntryTime || !current.scheduledExitTime) {
      throw new ConflictException(
        'No se puede verificar el horario histórico de esta asistencia frente a las recuperaciones del día.',
      );
    }

    for (const recovery of recoveries) {
      if (!recovery.scheduledEntryTime || !recovery.scheduledExitTime) {
        throw new ConflictException('Existe una recuperación sin horario verificable.');
      }

      const overlap = schedulesOverlap(
        current.scheduledEntryTime,
        current.scheduledExitTime,
        recovery.scheduledEntryTime,
        recovery.scheduledExitTime,
      );

      if (overlap) {
        throw new ConflictException(
          'La corrección se superpone con una recuperación del estudiante.',
        );
      }
    }
  }

  private snapshot(record: CorrectionRecord) {
    return {
      studentId: record.studentId,
      enrollmentId: record.enrollmentId,
      actualShiftId: record.actualShiftId,

      attendanceDate: formatDateOnly(record.attendanceDate),

      entryAt: record.entryAt?.toISOString() ?? null,

      status: record.status,
      registrationMethod: record.registrationMethod,

      scheduledEarlyEntryTime: formatAttendanceTime(record.scheduledEarlyEntryTime),

      scheduledEntryTime: formatAttendanceTime(record.scheduledEntryTime),

      scheduledExitTime: formatAttendanceTime(record.scheduledExitTime),

      appliedToleranceMinutes: record.appliedToleranceMinutes,

      isRecovery: record.isRecovery,
      isJustified: record.isJustified,
      justification: record.justification,

      justifiedAt: record.justifiedAt?.toISOString() ?? null,

      justifiedBy: record.justifiedBy,
      observations: record.observations,
      registeredBy: record.registeredBy,

      recoveryId: record.recovery?.id ?? null,

      recoveryStatus: record.recovery?.status ?? null,

      updatedAt: record.updatedAt.toISOString(),
    };
  }

  private serialize(record: CorrectionRecord) {
    const displayStatus =
      record.status === 'ABSENT' && record.recovery?.status === 'COMPLETED'
        ? 'RECOVERED'
        : record.isJustified && record.status === 'ABSENT'
          ? 'JUSTIFIED_ABSENT'
          : record.isJustified && record.status === 'LATE'
            ? 'JUSTIFIED_LATE'
            : record.status;

    return {
      id: record.id,

      ...this.snapshot(record),

      displayStatus,
      student: record.student,

      recovery: record.recovery
        ? {
            id: record.recovery.id,
            status: record.recovery.status,

            recoveryDate: formatDateOnly(record.recovery.recoveryDate),

            cancellationReason: record.recovery.cancellationReason,

            cancelledAt: record.recovery.cancelledAt?.toISOString() ?? null,

            cancelledBy: record.recovery.cancelledBy,
          }
        : null,

      createdAt: record.createdAt.toISOString(),
    };
  }
}
