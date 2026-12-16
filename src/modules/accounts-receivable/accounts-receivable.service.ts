import { Injectable, NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { todayDateOnly } from '../../common/utils/date.util';

import { getReceivableBalances } from '../../common/utils/receivable-balance.util';

import { QueryReceivablesDto, ReceivableFilter } from './dto/query-receivables.dto';

type DebtorRow = {
  id: number;
  code: string;
  firstNames: string;
  lastNames: string;
  dni: string | null;
  phone: string | null;
  pendingAmount: string;
  overdueAmount: string;
  dueTodayAmount: string;
  upcomingAmount: string;
  pendingReceivables: number;
};

type DebtorQueryResult = {
  total: number;
  pendingAmount: string;
  overdueAmount: string;
  dueTodayAmount: string;
  upcomingAmount: string;
  data: DebtorRow[];
};

@Injectable()
export class AccountsReceivableService {
  constructor(private readonly prisma: PrismaService) {}

  async findStudents(dto: QueryReceivablesDto) {
    const page = dto.page;
    const limit = dto.limit;
    const offset = (page - 1) * limit;

    const today = todayDateOnly();

    const words = (dto.search ?? '').trim().split(/\s+/).filter(Boolean);

    const searchConditions = words.map(
      (word) => Prisma.sql`
        (
          STRPOS(
            LOWER(
              CONCAT_WS(
                ' ',
                s.first_names,
                s.last_names,
                s.code,
                s.dni
              )
            ),
            LOWER(${word})
          ) > 0
        )
      `,
    );

    const searchFilter = searchConditions.length
      ? Prisma.sql`
          AND ${Prisma.join(searchConditions, ' AND ')}
        `
      : Prisma.empty;

    const periodFilter = dto.academicPeriodId
      ? Prisma.sql`
          AND (
            c.academic_period_id = ${dto.academicPeriodId}
            OR ex.academic_period_id = ${dto.academicPeriodId}
          )
        `
      : Prisma.empty;

    let statusFilter = Prisma.empty;

    switch (dto.status) {
      case ReceivableFilter.OVERDUE:
        statusFilter = Prisma.sql`
          WHERE overdue_amount > 0
        `;
        break;

      case ReceivableFilter.DUE_TODAY:
        statusFilter = Prisma.sql`
          WHERE due_today_amount > 0
        `;
        break;

      case ReceivableFilter.UPCOMING:
        statusFilter = Prisma.sql`
          WHERE upcoming_amount > 0
        `;
        break;
    }

    const [result] = await this.prisma.$queryRaw<DebtorQueryResult[]>(Prisma.sql`
      WITH scoped AS (
        SELECT
          ar.id,
          ar.student_id,
          ar.amount,
          ar.due_date
        FROM accounts_receivable ar
        INNER JOIN students s
          ON s.id = ar.student_id
        LEFT JOIN enrollments e
          ON e.id = ar.enrollment_id
        LEFT JOIN cycles c
          ON c.id = e.cycle_id
        LEFT JOIN exam_participants ep
          ON ep.id = ar.exam_participant_id
        LEFT JOIN exams ex
          ON ex.id = ep.exam_id
        WHERE ar.status = 'ACTIVE'
          ${searchFilter}
          ${periodFilter}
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
          ) AS net_paid
        FROM payment_allocations pa
        INNER JOIN scoped sc
          ON sc.id = pa.account_receivable_id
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
          ) AS net_adjustments
        FROM receivable_adjustments ra
        INNER JOIN scoped sc
          ON sc.id = ra.account_receivable_id
        GROUP BY ra.account_receivable_id
      ),

      balances AS (
        SELECT
          sc.id,
          sc.student_id,
          sc.due_date,
          sc.amount
            + COALESCE(a.net_adjustments, 0)
            - COALESCE(p.net_paid, 0)
            AS balance
        FROM scoped sc
        LEFT JOIN payment_totals p
          ON p.account_receivable_id = sc.id
        LEFT JOIN adjustment_totals a
          ON a.account_receivable_id = sc.id
      ),

      debtors AS (
        SELECT
          b.student_id,
          COUNT(*)::int AS pending_receivables,
          SUM(b.balance) AS pending_amount,
          SUM(
            CASE
              WHEN b.due_date < ${today}::date
                THEN b.balance
              ELSE 0
            END
          ) AS overdue_amount,
          SUM(
            CASE
              WHEN b.due_date = ${today}::date
                THEN b.balance
              ELSE 0
            END
          ) AS due_today_amount,
          SUM(
            CASE
              WHEN b.due_date > ${today}::date
                THEN b.balance
              ELSE 0
            END
          ) AS upcoming_amount
        FROM balances b
        WHERE b.balance > 0
        GROUP BY b.student_id
      ),

      filtered AS (
        SELECT *
        FROM debtors
        ${statusFilter}
      ),

      paginated AS (
        SELECT
          s.id,
          s.code,
          s.first_names AS "firstNames",
          s.last_names AS "lastNames",
          s.dni,
          s.phone,
          f.pending_amount::text
            AS "pendingAmount",
          f.overdue_amount::text
            AS "overdueAmount",
          f.due_today_amount::text
            AS "dueTodayAmount",
          f.upcoming_amount::text
            AS "upcomingAmount",
          f.pending_receivables
            AS "pendingReceivables"
        FROM filtered f
        INNER JOIN students s
          ON s.id = f.student_id
        ORDER BY
          s.last_names,
          s.first_names,
          s.id
        LIMIT ${limit}
        OFFSET ${offset}
      )

      SELECT
        (
          SELECT COUNT(*)::int
          FROM filtered
        ) AS total,

        COALESCE(
          (
            SELECT SUM(pending_amount)
            FROM filtered
          ),
          0
        )::text AS "pendingAmount",

        COALESCE(
          (
            SELECT SUM(overdue_amount)
            FROM filtered
          ),
          0
        )::text AS "overdueAmount",

        COALESCE(
          (
            SELECT SUM(due_today_amount)
            FROM filtered
          ),
          0
        )::text AS "dueTodayAmount",

        COALESCE(
          (
            SELECT SUM(upcoming_amount)
            FROM filtered
          ),
          0
        )::text AS "upcomingAmount",

        COALESCE(
          (
            SELECT jsonb_agg(
              to_jsonb(paginated)
              ORDER BY
                "lastNames",
                "firstNames",
                id
            )
            FROM paginated
          ),
          '[]'::jsonb
        ) AS data
    `);

    const total = result.total;

    return {
      data: result.data,

      totals: {
        pendingAmount: result.pendingAmount,
        overdueAmount: result.overdueAmount,
        dueTodayAmount: result.dueTodayAmount,
        upcomingAmount: result.upcomingAmount,
      },

      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPreviousPage: page > 1,
      },
    };
  }

  async findStudentReceivables(studentId: number) {
    return this.prisma.$transaction(
      async (tx) => {
        const student = await tx.student.findUnique({
          where: { id: studentId },

          select: {
            id: true,
            code: true,
            firstNames: true,
            lastNames: true,
            dni: true,
            phone: true,
            isActive: true,
          },
        });

        if (!student) {
          throw new NotFoundException('El estudiante no existe.');
        }

        const balances = await getReceivableBalances(tx, studentId);

        const receivables = await tx.accountReceivable.findMany({
          where: { studentId },

          select: {
            id: true,
            enrollmentId: true,
            examParticipantId: true,
            description: true,
            dueDate: true,
            installmentNumber: true,

            enrollment: {
              select: {
                id: true,
                status: true,

                cycle: {
                  select: {
                    id: true,
                    name: true,

                    academicPeriod: {
                      select: {
                        id: true,
                        code: true,
                      },
                    },
                  },
                },
              },
            },

            examParticipant: {
              select: {
                exam: {
                  select: {
                    id: true,
                    title: true,

                    academicPeriod: {
                      select: {
                        id: true,
                        code: true,
                      },
                    },
                  },
                },
              },
            },
          },

          orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        });

        const balanceMap = new Map(balances.map((item) => [item.id, item]));

        let pendingAmount = new Prisma.Decimal(0);
        let overdueAmount = new Prisma.Decimal(0);
        let dueTodayAmount = new Prisma.Decimal(0);
        let upcomingAmount = new Prisma.Decimal(0);

        let hasInconsistencies = false;

        const today = todayDateOnly();

        const items = receivables.map((receivable) => {
          const balance = balanceMap.get(receivable.id);

          if (!balance) {
            throw new Error('No se pudo conciliar una obligación.');
          }

          const inconsistent =
            balance.balance.lt(0) ||
            balance.netPaid.lt(0) ||
            balance.adjustedAmount.lt(0) ||
            (balance.status !== 'ACTIVE' && !balance.balance.isZero());

          if (inconsistent) {
            hasInconsistencies = true;
          }

          const pending = balance.status === 'ACTIVE' && balance.balance.gt(0);

          const dueDate = receivable.dueDate.getTime();

          const currentDate = today.getTime();

          if (pending) {
            pendingAmount = pendingAmount.plus(balance.balance);

            if (dueDate < currentDate) {
              overdueAmount = overdueAmount.plus(balance.balance);
            } else if (dueDate === currentDate) {
              dueTodayAmount = dueTodayAmount.plus(balance.balance);
            } else {
              upcomingAmount = upcomingAmount.plus(balance.balance);
            }
          }

          const period =
            receivable.enrollment?.cycle.academicPeriod ??
            receivable.examParticipant?.exam.academicPeriod ??
            null;

          const dueStatus = inconsistent
            ? 'INCONSISTENT'
            : !pending
              ? 'SETTLED'
              : dueDate < currentDate
                ? 'OVERDUE'
                : dueDate === currentDate
                  ? 'DUE_TODAY'
                  : 'UPCOMING';

          return {
            id: receivable.id,
            enrollmentId: receivable.enrollmentId,
            examParticipantId: receivable.examParticipantId,

            description: receivable.description,
            installmentNumber: receivable.installmentNumber,
            dueDate: receivable.dueDate,

            academicPeriod: period,

            cycle: receivable.enrollment?.cycle.name ?? null,

            enrollmentStatus: receivable.enrollment?.status ?? null,

            exam: receivable.examParticipant?.exam.title ?? null,

            concept: balance.concept,
            status: balance.status,
            dueStatus,

            amount: balance.amount.toFixed(2),
            netAdjustments: balance.netAdjustments.toFixed(2),

            adjustedAmount: balance.adjustedAmount.toFixed(2),

            netPaid: balance.netPaid.toFixed(2),
            balance: balance.balance.toFixed(2),

            collectible: pending && !inconsistent,
          };
        });

        return {
          student,

          totals: {
            pendingAmount: pendingAmount.toFixed(2),
            overdueAmount: overdueAmount.toFixed(2),
            dueTodayAmount: dueTodayAmount.toFixed(2),
            upcomingAmount: upcomingAmount.toFixed(2),
            hasInconsistencies,
          },

          items,
        };
      },
      {
        isolationLevel: 'RepeatableRead',
      },
    );
  }
}
