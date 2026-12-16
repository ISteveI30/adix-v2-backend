import { BadRequestException, ConflictException } from '@nestjs/common';

import { parseDateOnly, formatDateOnly } from '../../common/utils/date.util';

const DAY_MS = 86400000;

export function validateReconciliationRange(
  dateFrom: string,
  dateTo: string,
  controlStartDate: string,
  today: Date,
) {
  const from = parseDateOnly(dateFrom);
  const to = parseDateOnly(dateTo);
  const controlStart = parseDateOnly(controlStartDate);

  if (from > to) {
    throw new BadRequestException('La fecha inicial no puede ser posterior a la fecha final.');
  }

  if (to >= today) {
    throw new BadRequestException(
      'La conciliación histórica solo permite fechas anteriores al día actual.',
    );
  }

  if (from < controlStart) {
    throw new ConflictException(
      `El control de asistencia inició el ${formatDateOnly(controlStart)}.`,
    );
  }

  const days = Math.floor((to.getTime() - from.getTime()) / DAY_MS) + 1;

  if (days > 31) {
    throw new BadRequestException('El intervalo de conciliación no puede superar los 31 días.');
  }

  return {
    from,
    to,
    days,
  };
}
