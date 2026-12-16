import { BadRequestException } from '@nestjs/common';

import { AcademicCalendarEventType } from '../../generated/prisma/client';

export function validateCalendarEventType(
  eventType: AcademicCalendarEventType,
  requiresAttendance: boolean,
): void {
  if (['HOLIDAY', 'SUSPENSION'].includes(eventType) && requiresAttendance) {
    throw new BadRequestException('Los feriados y suspensiones no requieren asistencia.');
  }

  if (['RECOVERY', 'SPECIAL_CLASS'].includes(eventType) && !requiresAttendance) {
    throw new BadRequestException(
      'Las recuperaciones de clases y clases extraordinarias requieren asistencia.',
    );
  }
}

export function resolveCalendarAttendance(
  cycleId: number,
  attendanceDays: number[],
  dayOfWeek: number,
  events: {
    cycleId: number | null;
    requiresAttendance: boolean;
  }[],
): boolean {
  const specificEvents = events.filter((event) => event.cycleId === cycleId);

  const applicableEvents =
    specificEvents.length > 0 ? specificEvents : events.filter((event) => event.cycleId === null);

  if (applicableEvents.length === 0) {
    return attendanceDays.includes(dayOfWeek);
  }

  return applicableEvents.every((event) => event.requiresAttendance);
}
