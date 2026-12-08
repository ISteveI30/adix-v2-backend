import { PrismaClient } from '../../src/generated/prisma/client';

export async function seedPaymentMethods(
  prisma: PrismaClient,
) {
  await prisma.paymentMethod.createMany({
    data: [
      {
        code: 'CASH',
        name: 'Efectivo',
        requiresReference: false,
      },
      {
        code: 'YAPE',
        name: 'Yape',
        requiresReference: false,
      },
      {
        code: 'PLIN',
        name: 'Plin',
        requiresReference: false,
      },
      {
        code: 'TRANSFER',
        name: 'Transferencia bancaria',
        requiresReference: false,
      },
      {
        code: 'CARD',
        name: 'Tarjeta',
        requiresReference: false,
      },
      {
        code: 'OTHER',
        name: 'Otro',
        requiresReference: false,
      },
    ],
    skipDuplicates: true,
  });

  console.log('Payment methods: OK');
}