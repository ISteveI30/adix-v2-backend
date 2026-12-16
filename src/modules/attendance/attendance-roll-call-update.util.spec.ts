import { ConflictException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { updateRollCallAttendances } from './attendance-roll-call-update.util';

describe('updateRollCallAttendances', () => {
  const registeredAt = new Date('2026-12-14T13:30:00Z');

  const userId = 'test-user';

  const executeRaw = jest.fn();

  const tx = {
    $executeRaw: executeRaw,
  } as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('no ejecuta SQL cuando no hay actualizaciones', async () => {
    const result = await updateRollCallAttendances(tx, [], registeredAt, userId);

    expect(result).toBe(0);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('actualiza una asistencia mediante una sentencia', async () => {
    executeRaw.mockResolvedValue(1);

    const result = await updateRollCallAttendances(
      tx,
      [
        {
          attendanceId: 1,
          status: 'PRESENT',
          observations: null,
        },
      ],
      registeredAt,
      userId,
    );

    expect(result).toBe(1);
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('actualiza diferentes estados en una sola sentencia', async () => {
    executeRaw.mockResolvedValue(3);

    const result = await updateRollCallAttendances(
      tx,
      [
        {
          attendanceId: 1,
          status: 'PRESENT',
          observations: null,
        },
        {
          attendanceId: 2,
          status: 'LATE',
          observations: 'Llegó tarde.',
        },
        {
          attendanceId: 3,
          status: 'ABSENT',
          observations: 'No asistió.',
        },
      ],
      registeredAt,
      userId,
    );

    expect(result).toBe(3);
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('actualiza 500 registros en una sola sentencia', async () => {
    const updates = Array.from({ length: 500 }, (_, index) => ({
      attendanceId: index + 1,
      status: 'PRESENT' as const,
      observations: null,
    }));

    executeRaw.mockResolvedValue(500);

    const result = await updateRollCallAttendances(tx, updates, registeredAt, userId);

    expect(result).toBe(500);
    expect(executeRaw).toHaveBeenCalledTimes(1);
  });

  it('rechaza asistencias repetidas', async () => {
    await expect(
      updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: 1,
            status: 'PRESENT',
            observations: null,
          },
          {
            attendanceId: 1,
            status: 'LATE',
            observations: null,
          },
        ],
        registeredAt,
        userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('rechaza una actualización incompleta', async () => {
    executeRaw.mockResolvedValue(1);

    await expect(
      updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: 1,
            status: 'PRESENT',
            observations: null,
          },
          {
            attendanceId: 2,
            status: 'LATE',
            observations: null,
          },
        ],
        registeredAt,
        userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza registros que ya no pueden modificarse', async () => {
    executeRaw.mockResolvedValue(0);

    await expect(
      updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: 1,
            status: 'PRESENT',
            observations: null,
          },
        ],
        registeredAt,
        userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('propaga los errores de PostgreSQL', async () => {
    const error = new Error('Error de conexión.');

    executeRaw.mockRejectedValue(error);

    await expect(
      updateRollCallAttendances(
        tx,
        [
          {
            attendanceId: 1,
            status: 'PRESENT',
            observations: null,
          },
        ],
        registeredAt,
        userId,
      ),
    ).rejects.toThrow('Error de conexión.');
  });
});
