import { ConflictException, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import { AttendanceJustificationsService } from './attendance-justifications.service';

describe('AttendanceJustificationsService', () => {
  const userId = 'test-user';

  const attendance = {
    id: 1,
    studentId: 1,
    status: 'ABSENT',
    isJustified: false,
    justification: null,
    justifiedAt: null,
    justifiedBy: null,
  };

  const tx = {
    attendance: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };

  const prisma = {
    $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };

  const audit = {
    log: jest.fn(),
  };

  let service: AttendanceJustificationsService;

  beforeEach(() => {
    jest.clearAllMocks();

    tx.attendance.findUnique.mockResolvedValue(attendance);

    audit.log.mockResolvedValue(undefined);

    service = new AttendanceJustificationsService(
      prisma as unknown as PrismaService,
      audit as unknown as AuditService,
    );
  });

  it('permite justificar una falta', async () => {
    tx.attendance.update.mockResolvedValue({
      ...attendance,
      isJustified: true,
      justification: 'Motivo médico.',
      justifiedAt: new Date(),
      justifiedBy: userId,
    });

    const result = await service.justify(
      1,
      {
        justification: 'Motivo médico.',
      },
      userId,
    );

    expect(result.isJustified).toBe(true);
    expect(result.status).toBe('ABSENT');
    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('permite justificar una tardanza', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,
      status: 'LATE',
    });

    tx.attendance.update.mockResolvedValue({
      ...attendance,
      status: 'LATE',
      isJustified: true,
      justification: 'Problemas de transporte.',
      justifiedAt: new Date(),
      justifiedBy: userId,
    });

    const result = await service.justify(
      1,
      {
        justification: 'Problemas de transporte.',
      },
      userId,
    );

    expect(result.status).toBe('LATE');
    expect(result.isJustified).toBe(true);
  });

  it('impide justificar un presente', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,
      status: 'PRESENT',
    });

    await expect(
      service.justify(
        1,
        {
          justification: 'Motivo médico.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.attendance.update).not.toHaveBeenCalled();
  });

  it('permite modificar una justificación', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,
      isJustified: true,
      justification: 'Motivo anterior.',
      justifiedAt: new Date(),
      justifiedBy: userId,
    });

    tx.attendance.update.mockResolvedValue({
      ...attendance,
      isJustified: true,
      justification: 'Motivo actualizado.',
      justifiedAt: new Date(),
      justifiedBy: userId,
    });

    const result = await service.justify(
      1,
      {
        justification: 'Motivo actualizado.',
      },
      userId,
    );

    expect(result.justification).toBe('Motivo actualizado.');

    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('permite retirar una justificación', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,
      isJustified: true,
      justification: 'Motivo médico.',
      justifiedAt: new Date(),
      justifiedBy: userId,
    });

    tx.attendance.update.mockResolvedValue(attendance);

    const result = await service.remove(1, userId);

    expect(result.isJustified).toBe(false);
    expect(result.justification).toBeNull();
    expect(result.status).toBe('ABSENT');

    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('rechaza una asistencia inexistente', async () => {
    tx.attendance.findUnique.mockResolvedValue(null);

    await expect(
      service.justify(
        100,
        {
          justification: 'Motivo médico.',
        },
        userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('no modifica una justificación idéntica', async () => {
    tx.attendance.findUnique.mockResolvedValue({
      ...attendance,
      isJustified: true,
      justification: 'Motivo médico.',
      justifiedAt: new Date(),
      justifiedBy: userId,
    });

    await service.justify(
      1,
      {
        justification: 'Motivo médico.',
      },
      userId,
    );

    expect(tx.attendance.update).not.toHaveBeenCalled();

    expect(audit.log).not.toHaveBeenCalled();
  });

  it('no modifica una falta que no tiene justificación', async () => {
    const result = await service.remove(1, userId);

    expect(result.isJustified).toBe(false);

    expect(tx.attendance.update).not.toHaveBeenCalled();

    expect(audit.log).not.toHaveBeenCalled();
  });
});
