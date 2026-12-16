import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { AttendanceJustificationDto } from './dto/attendance-justification.dto';

const justificationSelect = {
  id: true,
  studentId: true,
  status: true,
  isJustified: true,
  justification: true,
  justifiedAt: true,
  justifiedBy: true,
} satisfies Prisma.AttendanceSelect;

type JustificationRecord = Prisma.AttendanceGetPayload<{
  select: typeof justificationSelect;
}>;

@Injectable()
export class AttendanceJustificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  justify(attendanceId: number, dto: AttendanceJustificationDto, userId: string) {
    return this.save(attendanceId, dto.justification, userId);
  }

  remove(attendanceId: number, userId: string) {
    return this.save(attendanceId, null, userId);
  }

  private async save(attendanceId: number, justification: string | null, userId: string) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.attendance.findUnique({
            where: {
              id: attendanceId,
            },
            select: justificationSelect,
          });

          if (!current) {
            throw new NotFoundException('El registro de asistencia no existe.');
          }

          if (current.status === 'PRESENT') {
            throw new ConflictException('Solo se pueden justificar faltas y tardanzas.');
          }

          if (
            current.justification === justification &&
            current.isJustified === (justification !== null)
          ) {
            return this.serialize(current);
          }

          const saved = await tx.attendance.update({
            where: {
              id: attendanceId,
            },

            data: {
              isJustified: justification !== null,
              justification,

              justifiedAt: justification ? new Date() : null,

              justifiedBy: justification ? userId : null,
            },

            select: justificationSelect,
          });

          await this.audit.log(
            {
              module: 'ATTENDANCE',
              action: 'UPDATE',
              entity: 'Attendance',
              entityId: attendanceId,

              previousData: this.serialize(current),
              newData: this.serialize(saved),

              description:
                justification === null
                  ? 'Retiro de justificación.'
                  : current.isJustified
                    ? 'Modificación de justificación.'
                    : 'Registro de justificación.',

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
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException(
          'La asistencia cambió durante la operación. Vuelve a intentarlo.',
        );
      }

      throw error;
    }
  }

  private serialize(record: JustificationRecord) {
    return {
      ...record,
      justifiedAt: record.justifiedAt?.toISOString() ?? null,
    };
  }
}
