import { BadRequestException } from '@nestjs/common';

export const APP_TIMEZONE = 'America/Lima';

export function parseDateOnly(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new BadRequestException(
      'La fecha debe tener el formato YYYY-MM-DD.',
    );
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException(
      'La fecha ingresada no es válida.',
    );
  }

  return date;
}

export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function getLocalDate(
  date: Date = new Date(),
): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find(
    (part) => part.type === 'year',
  )?.value;

  const month = parts.find(
    (part) => part.type === 'month',
  )?.value;

  const day = parts.find(
    (part) => part.type === 'day',
  )?.value;

  return `${year}-${month}-${day}`;
}

export function todayDateOnly(): Date {
  return parseDateOnly(getLocalDate());
}

export function addDays(
  date: Date,
  days: number,
): Date {
  const result = new Date(date.getTime());

  result.setUTCDate(
    result.getUTCDate() + days,
  );

  return result;
}

export function differenceInDays(
  startDate: Date,
  endDate: Date,
): number {
  const millisecondsPerDay = 86_400_000;

  const start = parseDateOnly(
    formatDateOnly(startDate),
  );

  const end = parseDateOnly(
    formatDateOnly(endDate),
  );

  return (
    (end.getTime() - start.getTime()) /
    millisecondsPerDay
  );
}