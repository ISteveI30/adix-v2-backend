import { PrismaClient } from '../../src/generated/prisma/client';

export async function seedCycleTypes(prisma: PrismaClient) {
  await prisma.cycleType.createMany({
    data: [
      { name: 'Preuniversitario semestral' },
      { name: 'Preuniversitario trimestral' },
      { name: 'Preuniversitario anual' },
      { name: 'Paralelo CEPUNT' },
      { name: 'Prequinto' },
      { name: 'Escolar formativo' },
      { name: 'Escolar verano 1 y 2' },
      { name: 'Escolar verano 3 y 4' },
      { name: 'Repaso' },
    ],
    skipDuplicates: true,
  });

  console.log('Cycle types: OK');
}