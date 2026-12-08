import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

import { seedAreas } from './seeds/areas.seed';
import { seedCareers } from './seeds/careers.seed';
import { seedCycleTypes } from './seeds/cycle-types.seed';
import { seedShifts } from './seeds/shifts.seed';
import { seedPaymentMethods } from './seeds/payment-methods.seed';
import { seedSettings } from './seeds/settings.seed';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not configured');
}

const adapter = new PrismaPg({
  connectionString,
});

const prisma = new PrismaClient({
  adapter,
});

async function main() {
  console.log('==============================');
  console.log('ADIX V2 - Database seed');
  console.log('==============================');

  await seedAreas(prisma);
  await seedCareers(prisma);
  await seedCycleTypes(prisma);
  await seedShifts(prisma);
  await seedPaymentMethods(prisma);
  await seedSettings(prisma);

  console.log('==============================');
  console.log('Seed completed successfully');
  console.log('==============================');
}

main()
  .catch((error) => {
    console.error('Seed error:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });