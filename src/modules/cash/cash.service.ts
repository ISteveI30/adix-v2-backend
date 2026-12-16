import { BadRequestException, Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { parseDateOnly, formatDateOnly, todayDateOnly } from '../../common/utils/date.util';

import { CashMovementType, QueryCashMovementsDto, QueryCashSummaryDto } from './dto/query-cash.dto';

type CashSummaryRow = {
  paymentMethodId: number;
  code: string;
  name: string;
  income: string;
  reversals: string;
  netAmount: string;
  paymentCount: number;
  reversalCount: number;
  movementCount: number;
};

type CashMovementRow = {
  id: number;
  operationCode: string;
  originalOperationCode: string;
  receiptNumber: string;
  originalReceiptNumber: string | null;

  studentId: number;
  studentCode: string;
  firstNames: string;
  lastNames: string;
  dni: string | null;

  paymentMethodId: number;
  paymentMethodName: string;

  type: 'PAYMENT' | 'REVERSAL';

  amount: string;
  signedAmount: string;

  paymentDate: string;
  createdAt: string;

  reference: string | null;
  reversalReason: string | null;
};

type CashMovementsResult = {
  total: number;
  data: CashMovementRow[];
};

@Injectable()
export class CashService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(dto: QueryCashSummaryDto) {
    const { dateFrom, dateTo } = this.getDateRange(dto);

    const rows = await this.prisma.$queryRaw<CashSummaryRow[]>`
        SELECT
          pm.id AS "paymentMethodId",
          pm.code,
          pm.name,

          ROUND(
            COALESCE(
              SUM(p.amount)
              FILTER (
                WHERE p.type = 'PAYMENT'
              ),
              0
            ),
            2
          )::text AS income,

          ROUND(
            COALESCE(
              SUM(p.amount)
              FILTER (
                WHERE p.type = 'REVERSAL'
              ),
              0
            ),
            2
          )::text AS reversals,

          ROUND(
            COALESCE(
              SUM(
                CASE
                  WHEN p.type = 'PAYMENT'
                    THEN p.amount
                  ELSE -p.amount
                END
              ),
              0
            ),
            2
          )::text AS "netAmount",

          COUNT(*)
          FILTER (
            WHERE p.type = 'PAYMENT'
          )::integer AS "paymentCount",

          COUNT(*)
          FILTER (
            WHERE p.type = 'REVERSAL'
          )::integer AS "reversalCount",

          COUNT(*)::integer AS "movementCount"

        FROM payments p

        INNER JOIN payment_methods pm
          ON pm.id = p.payment_method_id

        WHERE p.payment_date
          BETWEEN ${dateFrom}::date
          AND ${dateTo}::date

        GROUP BY
          pm.id,
          pm.code,
          pm.name

        ORDER BY pm.name ASC
      `;

    const totals = rows.reduce(
      (result, row) => ({
        income: result.income.plus(row.income),

        reversals: result.reversals.plus(row.reversals),

        netAmount: result.netAmount.plus(row.netAmount),

        paymentCount: result.paymentCount + row.paymentCount,

        reversalCount: result.reversalCount + row.reversalCount,

        movementCount: result.movementCount + row.movementCount,
      }),

      {
        income: new Prisma.Decimal(0),
        reversals: new Prisma.Decimal(0),
        netAmount: new Prisma.Decimal(0),
        paymentCount: 0,
        reversalCount: 0,
        movementCount: 0,
      },
    );

    return {
      dateFrom,
      dateTo,

      totals: {
        income: totals.income.toFixed(2),

        reversals: totals.reversals.toFixed(2),

        netAmount: totals.netAmount.toFixed(2),

        paymentCount: totals.paymentCount,

        reversalCount: totals.reversalCount,

        movementCount: totals.movementCount,
      },

      methods: rows,
    };
  }

  async getMovements(dto: QueryCashMovementsDto) {
    const { dateFrom, dateTo } = this.getDateRange(dto);

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const offset = (page - 1) * limit;

    const conditions: Prisma.Sql[] = [
      Prisma.sql`
        p.payment_date
          BETWEEN ${dateFrom}::date
          AND ${dateTo}::date
      `,
    ];

    if (dto.paymentMethodId) {
      conditions.push(
        Prisma.sql`
          p.payment_method_id =
            ${dto.paymentMethodId}
        `,
      );
    }

    if (dto.type && dto.type !== CashMovementType.ALL) {
      conditions.push(
        Prisma.sql`
          p.type::text = ${dto.type}
        `,
      );
    }

    if (dto.search?.trim()) {
      const terms = dto.search.trim().toLowerCase().split(/\s+/);

      for (const term of terms) {
        conditions.push(
          Prisma.sql`
            STRPOS(
              LOWER(
                CONCAT_WS(
                  ' ',
                  s.code,
                  s.dni,
                  s.first_names,
                  s.last_names,
                  p.receipt_number,
                  original.receipt_number,
                  p.reference
                )
              ),
              ${term}
            ) > 0
          `,
        );
      }
    }

    const [result] = await this.prisma.$queryRaw<CashMovementsResult[]>`
        WITH filtered_movements AS (
          SELECT
            p.id,

            p.operation_code,

            COALESCE(
              original.operation_code,
              p.operation_code
            ) AS original_operation_code,

            p.receipt_number,

            original.receipt_number
              AS original_receipt_number,

            s.id AS student_id,
            s.code AS student_code,
            s.first_names,
            s.last_names,
            s.dni,

            pm.id AS payment_method_id,
            pm.name AS payment_method_name,

            p.type,
            p.amount,

            CASE
              WHEN p.type = 'PAYMENT'
                THEN p.amount
              ELSE -p.amount
            END AS signed_amount,

            p.payment_date,
            p.created_at,

            p.reference,
            p.reversal_reason

          FROM payments p

          INNER JOIN students s
            ON s.id = p.student_id

          INNER JOIN payment_methods pm
            ON pm.id = p.payment_method_id

          LEFT JOIN payments original
            ON original.id = p.original_payment_id

          WHERE ${Prisma.join(conditions, ' AND ')}
        ),

        paginated_movements AS (
          SELECT *
          FROM filtered_movements

          ORDER BY
            payment_date DESC,
            created_at DESC,
            id DESC

          LIMIT ${limit}
          OFFSET ${offset}
        )

        SELECT
          (
            SELECT COUNT(*)::integer
            FROM filtered_movements
          ) AS total,

          COALESCE(
            (
              SELECT JSONB_AGG(
                JSONB_BUILD_OBJECT(
                  'id',
                    id,

                  'operationCode',
                    operation_code,

                  'originalOperationCode',
                    original_operation_code,

                  'receiptNumber',
                    receipt_number,

                  'originalReceiptNumber',
                    original_receipt_number,

                  'studentId',
                    student_id,

                  'studentCode',
                    student_code,

                  'firstNames',
                    first_names,

                  'lastNames',
                    last_names,

                  'dni',
                    dni,

                  'paymentMethodId',
                    payment_method_id,

                  'paymentMethodName',
                    payment_method_name,

                  'type',
                    type,

                  'amount',
                    ROUND(amount, 2)::text,

                  'signedAmount',
                    ROUND(signed_amount, 2)::text,

                  'paymentDate',
                    payment_date,

                  'createdAt',
                    created_at,

                  'reference',
                    reference,

                  'reversalReason',
                    reversal_reason
                )

                ORDER BY
                  payment_date DESC,
                  created_at DESC,
                  id DESC
              )

              FROM paginated_movements
            ),

            '[]'::jsonb
          ) AS data
      `;

    const total = result?.total ?? 0;

    const totalPages = Math.ceil(total / limit);

    return {
      dateFrom,
      dateTo,

      data: result?.data ?? [],

      meta: {
        page,
        limit,
        total,
        totalPages,

        hasNextPage: page < totalPages,

        hasPreviousPage: page > 1,
      },
    };
  }

  private getDateRange(dto: QueryCashSummaryDto) {
    const today = formatDateOnly(todayDateOnly());

    const dateFrom = dto.dateFrom ?? dto.dateTo ?? today;

    const dateTo = dto.dateTo ?? dto.dateFrom ?? today;

    const from = parseDateOnly(dateFrom);
    const to = parseDateOnly(dateTo);

    if (from.getTime() > to.getTime()) {
      throw new BadRequestException('La fecha inicial no puede superar la fecha final.');
    }

    const totalDays = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;

    if (totalDays > 366) {
      throw new BadRequestException('El rango de consulta no puede superar los 366 días.');
    }

    return {
      dateFrom,
      dateTo,
    };
  }
}
