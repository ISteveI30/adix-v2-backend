import { BadRequestException } from '@nestjs/common';

import type { PrismaService } from '../../database/prisma.service';

import { CashService } from './cash.service';

import { CashMovementType } from './dto/query-cash.dto';

describe('CashService', () => {
  let service: CashService;

  const queryRaw = jest.fn();

  beforeEach(() => {
    queryRaw.mockReset();

    const prisma = {
      $queryRaw: queryRaw,
    } as unknown as PrismaService;

    service = new CashService(prisma);
  });

  it('calcula ingresos y extornos por método', async () => {
    queryRaw.mockResolvedValue([
      {
        paymentMethodId: 1,
        code: 'CASH',
        name: 'Efectivo',
        income: '50.00',
        reversals: '0.00',
        netAmount: '50.00',
        paymentCount: 1,
        reversalCount: 0,
        movementCount: 1,
      },
      {
        paymentMethodId: 2,
        code: 'YAPE',
        name: 'Yape',
        income: '252.00',
        reversals: '100.00',
        netAmount: '152.00',
        paymentCount: 3,
        reversalCount: 1,
        movementCount: 4,
      },
    ]);

    const result = await service.getSummary({
      dateFrom: '2026-12-10',
      dateTo: '2026-12-10',
    });

    expect(result.totals).toEqual({
      income: '302.00',
      reversals: '100.00',
      netAmount: '202.00',
      paymentCount: 4,
      reversalCount: 1,
      movementCount: 5,
    });

    expect(result.methods).toHaveLength(2);

    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('devuelve importes en cero cuando no hay movimientos', async () => {
    queryRaw.mockResolvedValue([]);

    const result = await service.getSummary({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-01',
    });

    expect(result.methods).toEqual([]);

    expect(result.totals).toEqual({
      income: '0.00',
      reversals: '0.00',
      netAmount: '0.00',
      paymentCount: 0,
      reversalCount: 0,
      movementCount: 0,
    });
  });

  it('mantiene precisión monetaria en los totales', async () => {
    queryRaw.mockResolvedValue([
      {
        paymentMethodId: 1,
        code: 'CASH',
        name: 'Efectivo',
        income: '0.10',
        reversals: '0.00',
        netAmount: '0.10',
        paymentCount: 1,
        reversalCount: 0,
        movementCount: 1,
      },
      {
        paymentMethodId: 2,
        code: 'YAPE',
        name: 'Yape',
        income: '0.20',
        reversals: '0.00',
        netAmount: '0.20',
        paymentCount: 1,
        reversalCount: 0,
        movementCount: 1,
      },
    ]);

    const result = await service.getSummary({});

    expect(result.totals.income).toBe('0.30');

    expect(result.totals.netAmount).toBe('0.30');
  });

  it('permite un ingreso neto negativo por extornos', async () => {
    queryRaw.mockResolvedValue([
      {
        paymentMethodId: 2,
        code: 'YAPE',
        name: 'Yape',
        income: '0.00',
        reversals: '100.00',
        netAmount: '-100.00',
        paymentCount: 0,
        reversalCount: 1,
        movementCount: 1,
      },
    ]);

    const result = await service.getSummary({
      dateFrom: '2026-12-10',
      dateTo: '2026-12-10',
    });

    expect(result.totals.netAmount).toBe('-100.00');
  });

  it('consulta un solo día cuando no recibe fechas', async () => {
    queryRaw.mockResolvedValue([]);

    const result = await service.getSummary({});

    expect(result.dateFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect(result.dateFrom).toBe(result.dateTo);
  });

  it('utiliza la misma fecha cuando solo recibe dateFrom', async () => {
    queryRaw.mockResolvedValue([]);

    const result = await service.getSummary({
      dateFrom: '2026-12-09',
    });

    expect(result.dateFrom).toBe('2026-12-09');
    expect(result.dateTo).toBe('2026-12-09');
  });

  it('rechaza un rango invertido', async () => {
    await expect(
      service.getSummary({
        dateFrom: '2026-12-10',
        dateTo: '2026-12-09',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('rechaza fechas inexistentes', async () => {
    await expect(
      service.getSummary({
        dateFrom: '2026-02-30',
        dateTo: '2026-02-30',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('rechaza rangos mayores de 366 días', async () => {
    await expect(
      service.getSummary({
        dateFrom: '2025-01-01',
        dateTo: '2026-12-31',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('devuelve la metadata de paginación', async () => {
    queryRaw.mockResolvedValue([
      {
        total: 45,
        data: [
          {
            id: 21,
            receiptNumber: 'REC-00000021',
          },
        ],
      },
    ]);

    const result = await service.getMovements({
      page: 2,
      limit: 20,
      dateFrom: '2026-12-10',
      dateTo: '2026-12-10',
      type: CashMovementType.ALL,
    });

    expect(result.meta).toEqual({
      page: 2,
      limit: 20,
      total: 45,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });

    expect(result.data).toHaveLength(1);
  });

  it('devuelve un listado vacío sin movimientos', async () => {
    queryRaw.mockResolvedValue([
      {
        total: 0,
        data: [],
      },
    ]);

    const result = await service.getMovements({
      page: 1,
      limit: 20,
      type: CashMovementType.ALL,
    });

    expect(result.data).toEqual([]);

    expect(result.meta).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  });

  it('rechaza rangos inválidos antes de consultar movimientos', async () => {
    await expect(
      service.getMovements({
        page: 1,
        limit: 20,
        dateFrom: '2026-12-10',
        dateTo: '2026-12-09',
        type: CashMovementType.ALL,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(queryRaw).not.toHaveBeenCalled();
  });
});
