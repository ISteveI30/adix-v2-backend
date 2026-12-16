import { Prisma, ReceivableStatus, ReceivableConcept } from '../../generated/prisma/client';

type ReceivableBalanceRow = {
  id: number;
  concept: ReceivableConcept;
  status: ReceivableStatus;
  amount: Prisma.Decimal;
  netPaid: Prisma.Decimal;
  netAdjustments: Prisma.Decimal;
  hasPayments: boolean;
  hasAdjustments: boolean;
};

export async function getReceivableBalances(
  tx: Prisma.TransactionClient,
  studentId: number,
  enrollmentId?: number,
) {
  const enrollmentFilter =
    enrollmentId === undefined
      ? Prisma.empty
      : Prisma.sql`
          AND enrollment_id = ${enrollmentId}
        `;

  const rows = await tx.$queryRaw<ReceivableBalanceRow[]>`
    WITH obligations AS (
      SELECT
        id,
        concept,
        status,
        amount
      FROM accounts_receivable
      WHERE student_id = ${studentId}
      ${enrollmentFilter}
    ),

    payment_totals AS (
      SELECT
        pa.account_receivable_id,

        SUM(
          CASE
            WHEN p.type = 'PAYMENT'
              THEN pa.amount

            WHEN p.type = 'REVERSAL'
              THEN -pa.amount

            ELSE 0
          END
        ) AS net_paid,

        COUNT(*) > 0 AS has_payments

      FROM payment_allocations pa

      INNER JOIN obligations o
        ON o.id = pa.account_receivable_id

      INNER JOIN payments p
        ON p.id = pa.payment_id

      GROUP BY pa.account_receivable_id
    ),

    adjustment_totals AS (
      SELECT
        ra.account_receivable_id,

        SUM(
          CASE
            WHEN ra.type IN (
              'INCREASE',
              'RESTRUCTURE_IN'
            )
              THEN ra.amount

            ELSE -ra.amount
          END
        ) AS net_adjustments,

        COUNT(*) > 0 AS has_adjustments

      FROM receivable_adjustments ra

      INNER JOIN obligations o
        ON o.id = ra.account_receivable_id

      GROUP BY ra.account_receivable_id
    )

    SELECT
      o.id,
      o.concept::text AS concept,
      o.status::text AS status,
      o.amount,

      COALESCE(
        p.net_paid,
        0
      ) AS "netPaid",

      COALESCE(
        a.net_adjustments,
        0
      ) AS "netAdjustments",

      COALESCE(
        p.has_payments,
        false
      ) AS "hasPayments",

      COALESCE(
        a.has_adjustments,
        false
      ) AS "hasAdjustments"

    FROM obligations o

    LEFT JOIN payment_totals p
      ON p.account_receivable_id = o.id

    LEFT JOIN adjustment_totals a
      ON a.account_receivable_id = o.id

    ORDER BY o.id
  `;

  return rows.map((row) => {
    const amount = new Prisma.Decimal(row.amount);

    const netPaid = new Prisma.Decimal(row.netPaid);

    const netAdjustments = new Prisma.Decimal(row.netAdjustments);

    const adjustedAmount = amount.plus(netAdjustments);

    const balance = adjustedAmount.minus(netPaid);

    return {
      ...row,
      amount,
      netPaid,
      netAdjustments,
      adjustedAmount,
      balance,
    };
  });
}
