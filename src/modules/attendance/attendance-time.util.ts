import { BadRequestException } from '@nestjs/common';

type ScheduleValues = {
  earlyEntryTime?: Date | null;
  entryTime: Date | null;
  exitTime: Date | null;
  toleranceMinutes: number | null;
};

type ShiftValues = {
  earlyEntryTime?: Date | null;
  startTime: Date | null;
  endTime: Date | null;
  toleranceMinutes: number;
};

type ResolvedSchedule = {
  earlyEntryTime: Date | null;
  entryTime: Date | null;
  exitTime: Date | null;
  toleranceMinutes: number;
};

export function getAttendanceDate(instant: Date): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);

  const year = parts.find((part) => part.type === 'year')!.value;

  const month = parts.find((part) => part.type === 'month')!.value;

  const day = parts.find((part) => part.type === 'day')!.value;

  return new Date(`${year}-${month}-${day}T00:00:00.000Z`);
}

export function getIsoWeekday(date: Date) {
  return date.getUTCDay() || 7;
}

export function parseAttendanceTime(value: string): Date {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new BadRequestException('Horario inválido.');
  }

  return new Date(`1970-01-01T${value}:00.000Z`);
}

export function formatAttendanceTime(value: Date | null) {
  return value ? value.toISOString().slice(11, 16) : null;
}

export function resolveAttendanceSchedule(
  specific: ScheduleValues | null,
  group: ScheduleValues | null,
  shift: ShiftValues | null,
): ResolvedSchedule {
  const entryTime = specific?.entryTime ?? group?.entryTime ?? shift?.startTime ?? null;

  return {
    earlyEntryTime:
      specific?.earlyEntryTime ?? group?.earlyEntryTime ?? shift?.earlyEntryTime ?? entryTime,

    entryTime,

    exitTime: specific?.exitTime ?? group?.exitTime ?? shift?.endTime ?? null,

    toleranceMinutes:
      specific?.toleranceMinutes ?? group?.toleranceMinutes ?? shift?.toleranceMinutes ?? 0,
  };
}

export function getLimaTimeSeconds(instant: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);

  const hour = Number(parts.find((part) => part.type === 'hour')!.value);

  const minute = Number(parts.find((part) => part.type === 'minute')!.value);

  const second = Number(parts.find((part) => part.type === 'second')!.value);

  return hour * 3600 + minute * 60 + second;
}

export function getScheduleTimeSeconds(value: Date) {
  return value.getUTCHours() * 3600 + value.getUTCMinutes() * 60 + value.getUTCSeconds();
}

export function validateAttendanceSchedule(schedule: ResolvedSchedule) {
  if (!schedule.earlyEntryTime || !schedule.entryTime || !schedule.exitTime) {
    throw new BadRequestException('El horario de asistencia no está completamente configurado.');
  }

  const early = getScheduleTimeSeconds(schedule.earlyEntryTime);

  const start = getScheduleTimeSeconds(schedule.entryTime);

  const end = getScheduleTimeSeconds(schedule.exitTime);

  if (early > start) {
    throw new BadRequestException(
      'La entrada anticipada no puede ser posterior al inicio de clases.',
    );
  }

  if (end <= start) {
    throw new BadRequestException('La salida debe ser posterior al inicio de clases.');
  }

  if (!Number.isInteger(schedule.toleranceMinutes) || schedule.toleranceMinutes < 0) {
    throw new BadRequestException('La tolerancia del horario es inválida.');
  }

  const deadline = start + schedule.toleranceMinutes * 60;

  if (deadline > end) {
    throw new BadRequestException('La tolerancia supera el horario de salida.');
  }

  return {
    earlyEntryTime: schedule.earlyEntryTime,

    entryTime: schedule.entryTime,

    exitTime: schedule.exitTime,

    toleranceMinutes: schedule.toleranceMinutes,

    earlySeconds: early,
    entrySeconds: start,
    exitSeconds: end,
    deadlineSeconds: deadline,
  };
}

export function classifyAttendance(
  entryAt: Date,
  scheduledEntryTime: Date,
  toleranceMinutes: number,
): 'PRESENT' | 'LATE' {
  const arrival = getLimaTimeSeconds(entryAt);

  const deadline = getScheduleTimeSeconds(scheduledEntryTime) + toleranceMinutes * 60;

  return arrival <= deadline ? 'PRESENT' : 'LATE';
}

export function evaluateAttendanceWindow(
  instant: Date,
  schedule: ResolvedSchedule,
): 'BEFORE_WINDOW' | 'PRESENT' | 'LATE' | 'AFTER_WINDOW' {
  const valid = validateAttendanceSchedule(schedule);

  const arrival = getLimaTimeSeconds(instant);

  if (arrival < valid.earlySeconds) {
    return 'BEFORE_WINDOW';
  }

  if (arrival > valid.exitSeconds) {
    return 'AFTER_WINDOW';
  }

  return arrival <= valid.deadlineSeconds ? 'PRESENT' : 'LATE';
}
