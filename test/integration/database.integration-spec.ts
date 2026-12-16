import { PrismaService } from '../../src/database/prisma.service';
import { createTestDatabase } from './test-database';

describe('PostgreSQL integration', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    prisma = await createTestDatabase();
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

  it('utiliza exclusivamente la base de pruebas', async () => {
    const [database] = await prisma.$queryRaw<{ name: string }[]>`
      SELECT current_database() AS name
    `;

    expect(database.name).toBe('preadixdb_v2_test');
  });

  it('tiene disponible la tabla de asistencias', async () => {
    const total = await prisma.attendance.count();

    expect(total).toBeGreaterThanOrEqual(0);
  });

  it('tiene disponible la tabla de recuperaciones', async () => {
    const total = await prisma.attendanceRecovery.count();

    expect(total).toBeGreaterThanOrEqual(0);
  });

  it('tiene disponible la tabla de horarios particulares', async () => {
    const total = await prisma.cycleGroupSchedule.count();

    expect(total).toBeGreaterThanOrEqual(0);
  });
});
