import { BadRequestException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

type RequestedAllocation = {
  accountReceivableId: number;
  amount: string;
};

type RequestedMethod = {
  paymentMethodId: number;
  amount: string;
  reference?: string;
};

const MAX_AMOUNT = new Prisma.Decimal('9999999999.99');

export function parsePaymentAmount(value: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) {
    throw new BadRequestException('El importe del pago no es válido.');
  }

  const amount = new Prisma.Decimal(value);

  if (!amount.isFinite() || amount.lte(0) || amount.gt(MAX_AMOUNT) || amount.decimalPlaces() > 2) {
    throw new BadRequestException(
      'Los importes deben ser mayores a cero y tener hasta dos decimales.',
    );
  }

  return amount;
}

export function distributePayment(allocations: RequestedAllocation[], methods: RequestedMethod[]) {
  if (!allocations.length || !methods.length) {
    throw new BadRequestException('Selecciona las obligaciones y métodos de pago.');
  }

  const uniqueIds = new Set(allocations.map((item) => item.accountReceivableId));

  if (uniqueIds.size !== allocations.length) {
    throw new BadRequestException('No se permiten obligaciones duplicadas.');
  }

  const requested = allocations.map((item) => ({
    accountReceivableId: item.accountReceivableId,
    amount: parsePaymentAmount(item.amount),
  }));

  const paymentMethods = methods.map((item) => ({
    paymentMethodId: item.paymentMethodId,
    amount: parsePaymentAmount(item.amount),
    reference: item.reference?.trim() || null,
  }));

  const allocationTotal = requested.reduce(
    (sum, item) => sum.plus(item.amount),
    new Prisma.Decimal(0),
  );

  const paymentTotal = paymentMethods.reduce(
    (sum, item) => sum.plus(item.amount),
    new Prisma.Decimal(0),
  );

  if (!allocationTotal.equals(paymentTotal)) {
    throw new BadRequestException('Los métodos de pago deben sumar el total de los abonos.');
  }

  if (paymentTotal.gt(MAX_AMOUNT)) {
    throw new BadRequestException('El total de la operación supera el importe permitido.');
  }

  const remaining = requested.map((item) => ({
    ...item,
    remainingAmount: item.amount,
  }));

  let allocationIndex = 0;

  const distributed = paymentMethods.map((method) => {
    let available = method.amount;

    const methodAllocations: {
      accountReceivableId: number;
      amount: Prisma.Decimal;
    }[] = [];

    while (available.gt(0)) {
      const obligation = remaining[allocationIndex];

      if (!obligation) {
        throw new Error('No se pudo distribuir el importe del pago.');
      }

      const assigned = Prisma.Decimal.min(available, obligation.remainingAmount);

      methodAllocations.push({
        accountReceivableId: obligation.accountReceivableId,

        amount: assigned,
      });

      available = available.minus(assigned);

      obligation.remainingAmount = obligation.remainingAmount.minus(assigned);

      if (obligation.remainingAmount.isZero()) {
        allocationIndex++;
      }
    }

    return {
      ...method,
      allocations: methodAllocations,
    };
  });

  if (remaining.some((item) => !item.remainingAmount.isZero())) {
    throw new Error('La distribución de pagos quedó incompleta.');
  }

  return {
    total: paymentTotal,
    requested,
    payments: distributed,
  };
}
