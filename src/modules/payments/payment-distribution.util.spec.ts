import { distributePayment, parsePaymentAmount } from './payment-distribution.util';

describe('Payment distribution', () => {
  it('distribuye un pago completo', () => {
    const result = distributePayment(
      [
        {
          accountReceivableId: 1,
          amount: '400.00',
        },
      ],
      [
        {
          paymentMethodId: 1,
          amount: '400.00',
        },
      ],
    );

    expect(result.total.toFixed(2)).toBe('400.00');

    expect(result.payments[0].allocations[0].amount.toFixed(2)).toBe('400.00');
  });

  it('distribuye un pago mixto entre obligaciones', () => {
    const result = distributePayment(
      [
        {
          accountReceivableId: 4,
          amount: '15.00',
        },
        {
          accountReceivableId: 11,
          amount: '200.00',
        },
      ],
      [
        {
          paymentMethodId: 1,
          amount: '100.00',
        },
        {
          paymentMethodId: 2,
          amount: '115.00',
        },
      ],
    );

    expect(result.total.toFixed(2)).toBe('215.00');

    expect(
      result.payments[0].allocations.map((item) => ({
        id: item.accountReceivableId,
        amount: item.amount.toFixed(2),
      })),
    ).toEqual([
      { id: 4, amount: '15.00' },
      { id: 11, amount: '85.00' },
    ]);

    expect(
      result.payments[1].allocations.map((item) => ({
        id: item.accountReceivableId,
        amount: item.amount.toFixed(2),
      })),
    ).toEqual([{ id: 11, amount: '115.00' }]);
  });

  it('distribuye centavos sin diferencias', () => {
    const result = distributePayment(
      [
        {
          accountReceivableId: 1,
          amount: '0.01',
        },
        {
          accountReceivableId: 2,
          amount: '0.02',
        },
      ],
      [
        {
          paymentMethodId: 1,
          amount: '0.03',
        },
      ],
    );

    expect(result.total.toFixed(2)).toBe('0.03');

    expect(result.payments[0].allocations).toHaveLength(2);
  });

  it('rechaza métodos que no coinciden con los abonos', () => {
    expect(() =>
      distributePayment(
        [
          {
            accountReceivableId: 1,
            amount: '100.00',
          },
        ],
        [
          {
            paymentMethodId: 1,
            amount: '90.00',
          },
        ],
      ),
    ).toThrow();
  });

  it('rechaza obligaciones duplicadas', () => {
    expect(() =>
      distributePayment(
        [
          {
            accountReceivableId: 1,
            amount: '50.00',
          },
          {
            accountReceivableId: 1,
            amount: '50.00',
          },
        ],
        [
          {
            paymentMethodId: 1,
            amount: '100.00',
          },
        ],
      ),
    ).toThrow();
  });

  it('rechaza una operación sin obligaciones', () => {
    expect(() =>
      distributePayment(
        [],
        [
          {
            paymentMethodId: 1,
            amount: '100.00',
          },
        ],
      ),
    ).toThrow();
  });

  it('rechaza una operación sin métodos', () => {
    expect(() =>
      distributePayment(
        [
          {
            accountReceivableId: 1,
            amount: '100.00',
          },
        ],
        [],
      ),
    ).toThrow();
  });

  it.each(['0', '-10', '10.123', 'abc', 'NaN', 'Infinity', '10000000000.00'])(
    'rechaza el importe inválido %s',
    (amount) => {
      expect(() => parsePaymentAmount(amount)).toThrow();
    },
  );
});
