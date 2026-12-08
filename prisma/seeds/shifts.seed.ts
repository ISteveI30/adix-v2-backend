import { PrismaClient } from '../../src/generated/prisma/client';

export async function seedShifts(prisma: PrismaClient) {
  await prisma.shift.createMany({
    data: [
      {
        code: 'MORNING',
        name: 'Mañana',
        toleranceMinutes: 0,
      },
      {
        code: 'AFTERNOON',
        name: 'Tarde',
        toleranceMinutes: 0,
      },
      {
        code: 'FULL_DAY',
        name: 'Mañana y tarde',
        toleranceMinutes: 0,
      },
    ],
    skipDuplicates: true,
  });

  console.log('Shifts: OK');
}