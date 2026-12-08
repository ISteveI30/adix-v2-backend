import { PrismaClient } from '../../src/generated/prisma/client';

export async function seedAreas(prisma: PrismaClient) {
  await prisma.area.createMany({
    data: [
      {
        code: 'A',
        name: 'Ciencias de la vida y la salud',
      },
      {
        code: 'B',
        name: 'Ciencias básicas y tecnológicas',
      },
      {
        code: 'C',
        name: 'Ciencias de la persona',
      },
      {
        code: 'D',
        name: 'Ciencias económicas',
      },
    ],
    skipDuplicates: true,
  });

  console.log('Areas: OK');
}