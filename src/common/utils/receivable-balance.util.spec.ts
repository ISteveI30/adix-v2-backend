import { Prisma } from '../../generated/prisma/client';

import { getReceivableBalances } from './receivable-balance.util';

function createTransaction(amount: string, netPaid: string, netAdjustments: string) {
  const queryRaw = jest.fn().mockResolvedValue([
    {
      id: 1,
      concept: 'TUITION',
      status: 'ACTIVE',

      amount: new Prisma.Decimal(amount),

      netPaid: new Prisma.Decimal(netPaid),

      netAdjustments: new Prisma.Decimal(netAdjustments),

      hasPayments: netPaid !== '0',

      hasAdjustments: netAdjustments !== '0',
    },
  ]);

  const tx = {
    $queryRaw: queryRaw,
  } as unknown as Prisma.TransactionClient;

  return {
    tx,
    queryRaw,
  };
}

describe('getReceivableBalances', () => {
  it('calcula una obligación sin movimientos', async () => {
    const { tx } = createTransaction('500.00', '0', '0');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.toFixed(2)).toBe('500.00');
  });

  it('descuenta los pagos realizados', async () => {
    const { tx } = createTransaction('500.00', '200.00', '0');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.toFixed(2)).toBe('300.00');
  });

  it('considera pagos netos después de extornos', async () => {
    const { tx } = createTransaction('500.00', '150.00', '0');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.toFixed(2)).toBe('350.00');
  });

  it('considera una condonación parcial', async () => {
    const { tx } = createTransaction('500.00', '150.00', '-100.00');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.toFixed(2)).toBe('250.00');
  });

  it('calcula un saldo totalmente condonado', async () => {
    const { tx } = createTransaction('500.00', '200.00', '-300.00');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.isZero()).toBe(true);
  });

  it('considera los incrementos de una obligación', async () => {
    const { tx } = createTransaction('500.00', '100.00', '50.00');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.toFixed(2)).toBe('450.00');
  });

  it('no oculta saldos negativos', async () => {
    const { tx } = createTransaction('100.00', '150.00', '0');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.toFixed(2)).toBe('-50.00');
  });

  it('mantiene la precisión decimal', async () => {
    const { tx } = createTransaction('0.30', '0.10', '-0.20');

    const [result] = await getReceivableBalances(tx, 1, 1);

    expect(result.balance.toFixed(2)).toBe('0.00');
  });

  it('consulta las obligaciones en una sola operación', async () => {
    const { tx, queryRaw } = createTransaction('500.00', '200.00', '0');

    await getReceivableBalances(tx, 1, 1);

    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});
