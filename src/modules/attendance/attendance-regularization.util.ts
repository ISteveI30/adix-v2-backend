import { BadRequestException, ConflictException } from '@nestjs/common';

import { AttendanceStatus } from '../../generated/prisma/client';

import { formatDateOnly } from '../../common/utils/date.util';

export function validateHistoricalStability(
  attendanceDate: Date,
  records: {
    name: string;
    createdAt?: Date | null;
    updatedAt?: Date | null;
  }[],
): void {
  const dayStart = new Date(`${formatDateOnly(attendanceDate)}T00:00:00-05:00`);

  for (const record of records) {
    if (
      (record.createdAt && record.createdAt >= dayStart) ||
      (record.updatedAt && record.updatedAt >= dayStart)
    ) {
      throw new ConflictException(
        `${record.name} tiene cambios desde la fecha evaluada. Requiere revisión histórica.`,
      );
    }
  }
}

export function resolveRegularizationEntry(
  attendanceDate: Date,
  status: AttendanceStatus,
  entryTime?: string | null,
): Date | null {
  if (status === 'ABSENT') {
    if (entryTime != null) {
      throw new BadRequestException('Una falta no puede tener hora de ingreso.');
    }

    return null;
  }

  if (!entryTime) {
    throw new BadRequestException('Ingresa la hora de asistencia.');
  }

  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(entryTime)) {
    throw new BadRequestException('La hora de ingreso no es válida.');
  }

  return new Date(`${formatDateOnly(attendanceDate)}T${entryTime}:00-05:00`);
}
