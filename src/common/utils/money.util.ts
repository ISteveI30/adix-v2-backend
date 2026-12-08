import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

export type MoneyValue =
  | string
  | number
  | Prisma.Decimal;

const MAX_MONEY = new Prisma.Decimal('9999999999.99');

export function toMoney(
  value: MoneyValue,
): Prisma.Decimal {
  let amount: Prisma.Decimal;

  try {
    amount = new Prisma.Decimal(value);
  } catch {
    throw new BadRequestException(
      'El importe ingresado no es válido.',
    );
  }

  if (
    !amount.isFinite() ||
    amount.abs().greaterThan(MAX_MONEY) ||
    amount.decimalPlaces() > 2
  ) {
    throw new BadRequestException(
      'El importe ingresado no es válido.',
    );
  }

  return amount;
}

export function sumMoney(
  values: MoneyValue[],
): Prisma.Decimal {
  return values.reduce<Prisma.Decimal>(
    (total, value) => total.plus(toMoney(value)),
    new Prisma.Decimal(0),
  );
}

export function isPositiveMoney(
  value: MoneyValue,
): boolean {
  return toMoney(value).greaterThan(0);
}

export function isNegativeMoney(
  value: MoneyValue,
): boolean {
  return toMoney(value).lessThan(0);
}

export function formatMoney(
  value: MoneyValue,
): string {
  return toMoney(value).toFixed(2);
}