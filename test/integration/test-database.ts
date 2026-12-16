import 'dotenv/config';

import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/database/prisma.service';

export async function createTestDatabase() {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL no está configurado.');
  }

  const url = new URL(databaseUrl);

  url.pathname = '/preadixdb_v2_test';

  const config = new ConfigService({
    DATABASE_URL: url.toString(),
  });

  const prisma = new PrismaService(config);

  try {
    await prisma.$connect();

    const [database] = await prisma.$queryRaw<{ name: string }[]>`
      SELECT current_database() AS name
    `;

    if (database?.name !== 'preadixdb_v2_test') {
      throw new Error('La conexión no pertenece a la base de datos de pruebas.');
    }

    return prisma;
  } catch (error) {
    await prisma.$disconnect();

    throw error;
  }
}
