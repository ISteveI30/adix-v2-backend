import { BadRequestException, Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { parseDateOnly } from '../../common/utils/date.util';

import { PaymentHistoryStatus, QueryPaymentsDto } from './dto/query-payments.dto';

type PaymentHistoryRow = {
  operationCode: string;
  receiptNumber: string;
  paymentDate: string;
  studentId: number;
  studentCode: string;
  firstNames: string;
  lastNames: string;
  dni: string | null;
  methods: string[];
  total: string;
  reversedTotal: string;
  netTotal: string;

  status: 'REGISTERED' | 'REVERSED' | 'PARTIALLY_REVERSED';
};

type PaymentHistoryResult = {
  total: number;
  data: PaymentHistoryRow[];
};

@Injectable()
export class PaymentHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(dto: QueryPaymentsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const offset = (page - 1) * limit;

    if (dto.dateFrom) {
      parseDateOnly(dto.dateFrom);
    }

    if (dto.dateTo) {
      parseDateOnly(dto.dateTo);
    }

    if (dto.dateFrom && dto.dateTo && dto.dateFrom > dto.dateTo) {
      throw new BadRequestException('La fecha inicial no puede superar la fecha final.');
    }

    const conditions: Prisma.Sql[] = [Prisma.sql`p.type = 'PAYMENT'`];

    if (dto.dateFrom) {
      conditions.push(
        Prisma.sql`
          p.payment_date >= ${dto.dateFrom}::date
        `,
      );
    }

    if (dto.dateTo) {
      conditions.push(
        Prisma.sql`
          p.payment_date <= ${dto.dateTo}::date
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
                  p.receipt_number
                )
              ),
              ${term}
            ) > 0
          `,
        );
      }
    }

    const methodCondition = dto.paymentMethodId
      ? Prisma.sql`
          HAVING BOOL_OR(
            p.payment_method_id = ${dto.paymentMethodId}
          )
        `
      : Prisma.empty;

    const statusCondition =
      dto.status && dto.status !== PaymentHistoryStatus.ALL
        ? Prisma.sql`
            WHERE status = ${dto.status}
          `
        : Prisma.empty;

    const [result] = await this.prisma.$queryRaw<PaymentHistoryResult[]>`
        WITH grouped_operations AS (
          SELECT
            p.operation_code,
            p.receipt_number,
            p.payment_date,
            MIN(p.id) AS first_payment_id,

            s.id AS student_id,
            s.code AS student_code,
            s.first_names,
            s.last_names,
            s.dni,

            ARRAY_AGG(
              DISTINCT pm.name
              ORDER BY pm.name
            ) AS methods,

            SUM(p.amount) AS total,

            COALESCE(
              SUM(r.amount),
              0
            ) AS reversed_total

          FROM payments p

          INNER JOIN students s
            ON s.id = p.student_id

          INNER JOIN payment_methods pm
            ON pm.id = p.payment_method_id

          LEFT JOIN payments r
            ON r.original_payment_id = p.id
            AND r.type = 'REVERSAL'

          WHERE ${Prisma.join(conditions, ' AND ')}

          GROUP BY
            p.operation_code,
            p.receipt_number,
            p.payment_date,
            s.id,
            s.code,
            s.first_names,
            s.last_names,
            s.dni

          ${methodCondition}
        ),

        classified_operations AS (
          SELECT
            *,

            total - reversed_total AS net_total,

            CASE
              WHEN reversed_total = 0
                THEN 'REGISTERED'

              WHEN reversed_total = total
                THEN 'REVERSED'

              ELSE 'PARTIALLY_REVERSED'
            END AS status

          FROM grouped_operations
        ),

        filtered_operations AS (
          SELECT *
          FROM classified_operations

          ${statusCondition}
        ),

        paginated_operations AS (
          SELECT *
          FROM filtered_operations

          ORDER BY
            payment_date DESC,
            first_payment_id DESC

          LIMIT ${limit}
          OFFSET ${offset}
        )

        SELECT
          (
            SELECT COUNT(*)::integer
            FROM filtered_operations
          ) AS total,

          COALESCE(
            (
              SELECT JSONB_AGG(
                JSONB_BUILD_OBJECT(
                  'operationCode',
                    operation_code,

                  'receiptNumber',
                    receipt_number,

                  'paymentDate',
                    payment_date,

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

                  'methods',
                    methods,

                  'total',
                    ROUND(total, 2)::text,

                  'reversedTotal',
                    ROUND(reversed_total, 2)::text,

                  'netTotal',
                    ROUND(net_total, 2)::text,

                  'status',
                    status
                )

                ORDER BY
                  payment_date DESC,
                  first_payment_id DESC
              )

              FROM paginated_operations
            ),

            '[]'::jsonb
          ) AS data
      `;

    const total = result?.total ?? 0;
    const totalPages = Math.ceil(total / limit);

    return {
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
}
