import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { formatDateOnly, parseDateOnly, todayDateOnly } from '../../common/utils/date.util';
import {
  CashFlowReportDto,
  FinancialReportDto,
  OverdueReportDto,
} from './dto/financial-report.dto';

type FinancialTotals = {
  originalAmount: string;
  adjustments: string;
  obligations: string;
  collected: string;
  pending: string;
  overdue: string;
  debtors: number;
  overdueStudents: number;
  collectionRate: number | null;
  inconsistentReceivables: number;
};
type Breakdown = {
  id: number | null;
  name: string;
  obligations: string;
  collected: string;
  pending: string;
  overdue: string;
  collectionRate: number | null;
};
type Overview = {
  totals: FinancialTotals;
  cycles: Breakdown[];
  concepts: Breakdown[];
  aging: { bucket: string; amount: string; obligations: number }[];
};
type CashAmounts = { income: string; reversals: string; net: string };
type CashFlow = {
  totals: CashAmounts;
  daily: (CashAmounts & { date: string })[];
  monthly: (CashAmounts & { month: string })[];
  methods: (CashAmounts & { id: number; name: string })[];
  concepts: (CashAmounts & { concept: string })[];
  periods: (CashAmounts & { id: number | null; name: string })[];
  unallocated: CashAmounts;
};
type OverdueRow = {
  studentId: number;
  code: string;
  firstNames: string;
  lastNames: string;
  dni: string | null;
  amount: string;
  obligations: number;
  oldestDueDate: string;
  daysOverdue: number;
};

@Injectable()
export class FinancialReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // Aggregate independently before joining: a receivable may have multiple adjustments and allocations.
  private balances(periodId: number | undefined, asOf: string) {
    const filter =
      periodId === undefined
        ? Prisma.empty
        : Prisma.sql`WHERE COALESCE(c.academic_period_id, ex.academic_period_id) = ${periodId}`;
    return Prisma.sql`
      scoped AS (
        SELECT ar.id, ar.student_id, ar.concept, ar.amount, ar.due_date, ar.status,
          COALESCE(c.id, ec.id) AS cycle_id,
          COALESCE(c.name, ec.name, 'Sin ciclo') AS cycle_name
        FROM accounts_receivable ar
        LEFT JOIN enrollments e ON e.id = ar.enrollment_id
        LEFT JOIN cycles c ON c.id = e.cycle_id
        LEFT JOIN exam_participants ep ON ep.id = ar.exam_participant_id
        LEFT JOIN exams ex ON ex.id = ep.exam_id
        LEFT JOIN cycles ec ON ec.id = ep.cycle_id
        ${filter}
      ), adjustments AS (
        SELECT a.account_receivable_id, SUM(CASE WHEN a.type IN ('INCREASE','TRANSFER_IN','RESTRUCTURE_IN') THEN a.amount ELSE -a.amount END) AS delta
        FROM receivable_adjustments a INNER JOIN scoped s ON s.id = a.account_receivable_id
        GROUP BY a.account_receivable_id
      ), paid AS (
        SELECT pa.account_receivable_id, SUM(CASE WHEN p.type = 'PAYMENT' THEN pa.amount ELSE -pa.amount END) AS net_paid
        FROM payment_allocations pa INNER JOIN scoped s ON s.id = pa.account_receivable_id
        INNER JOIN payments p ON p.id = pa.payment_id GROUP BY pa.account_receivable_id
      ), amounts AS (
        SELECT s.*, COALESCE(a.delta,0) AS delta, s.amount + COALESCE(a.delta,0) AS adjusted,
          COALESCE(p.net_paid,0) AS collected
        FROM scoped s LEFT JOIN adjustments a ON a.account_receivable_id = s.id
        LEFT JOIN paid p ON p.account_receivable_id = s.id
      ), balances AS (
        SELECT *, adjusted - collected AS balance,
          CASE WHEN status = 'ACTIVE' AND due_date < ${asOf}::date THEN GREATEST(adjusted-collected,0) ELSE 0 END AS overdue,
          ${asOf}::date - due_date AS days_overdue,
          (adjusted < 0 OR collected < 0 OR adjusted-collected < 0 OR (status <> 'ACTIVE' AND adjusted-collected <> 0)) AS inconsistent
        FROM amounts
      )`;
  }

  async getOverview(dto: FinancialReportDto) {
    const asOf = formatDateOnly(todayDateOnly());
    const [row] = await this.prisma.$queryRaw<{ report: Overview }[]>`
      WITH ${this.balances(dto.academicPeriodId, asOf)},
      totals AS (
        SELECT COALESCE(SUM(amount),0) AS original, COALESCE(SUM(delta),0) AS adjustments,
          COALESCE(SUM(adjusted),0) AS obligations, COALESCE(SUM(collected),0) AS collected,
          COALESCE(SUM(balance) FILTER (WHERE status = 'ACTIVE' AND balance > 0),0) AS pending,
          COALESCE(SUM(overdue),0) AS overdue,
          COUNT(DISTINCT student_id) FILTER (WHERE status = 'ACTIVE' AND balance > 0)::int AS debtors,
          COUNT(DISTINCT student_id) FILTER (WHERE overdue > 0)::int AS overdue_students,
          COUNT(*) FILTER (WHERE inconsistent)::int AS inconsistent_count
        FROM balances
      ), grouped AS (
        SELECT CASE WHEN GROUPING(concept)=0 THEN 'concept' ELSE 'cycle' END AS category,
          cycle_id AS id, COALESCE(concept::text, cycle_name) AS name,
          SUM(adjusted) AS obligations, SUM(collected) AS collected,
          COALESCE(SUM(balance) FILTER (WHERE status='ACTIVE' AND balance>0),0) AS pending, SUM(overdue) AS overdue
        FROM balances GROUP BY GROUPING SETS ((cycle_id,cycle_name),(concept))
      ), breakdown AS (
        SELECT category, JSONB_AGG(JSONB_BUILD_OBJECT('id',id,'name',name,'obligations',ROUND(obligations,2)::text,
          'collected',ROUND(collected,2)::text,'pending',ROUND(pending,2)::text,'overdue',ROUND(overdue,2)::text,
          'collectionRate',ROUND(100*collected/NULLIF(obligations,0),2)) ORDER BY obligations DESC,name) AS data
        FROM grouped GROUP BY category
      ), aging AS (
        SELECT CASE WHEN days_overdue<=30 THEN 1 WHEN days_overdue<=60 THEN 2 WHEN days_overdue<=90 THEN 3 ELSE 4 END AS bucket,
          SUM(overdue) AS amount, COUNT(*)::int AS obligations FROM balances WHERE overdue>0 GROUP BY 1
      )
      SELECT JSONB_BUILD_OBJECT(
        'totals',JSONB_BUILD_OBJECT('originalAmount',ROUND(original,2)::text,'adjustments',ROUND(adjustments,2)::text,
          'obligations',ROUND(obligations,2)::text,'collected',ROUND(collected,2)::text,'pending',ROUND(pending,2)::text,
          'overdue',ROUND(overdue,2)::text,'debtors',debtors,'overdueStudents',overdue_students,
          'collectionRate',ROUND(100*collected/NULLIF(obligations,0),2),'inconsistentReceivables',inconsistent_count),
        'cycles',COALESCE((SELECT data FROM breakdown WHERE category='cycle'),'[]'::jsonb),
        'concepts',COALESCE((SELECT data FROM breakdown WHERE category='concept'),'[]'::jsonb),
        'aging',(SELECT JSONB_AGG(JSONB_BUILD_OBJECT('bucket',v.label,'amount',ROUND(COALESCE(a.amount,0),2)::text,
          'obligations',COALESCE(a.obligations,0)) ORDER BY v.id) FROM (VALUES (1,'1-30'),(2,'31-60'),(3,'61-90'),(4,'91+')) v(id,label) LEFT JOIN aging a ON a.bucket=v.id)
      ) AS report FROM totals WHERE EXISTS (SELECT 1 FROM academic_periods WHERE id=${dto.academicPeriodId})`;
    if (!row) throw new NotFoundException('El periodo académico no existe.');
    return { academicPeriodId: dto.academicPeriodId, asOf, ...row.report };
  }

  async getCashFlow(dto: CashFlowReportDto) {
    const from = parseDateOnly(dto.dateFrom);
    const to = parseDateOnly(dto.dateTo);
    const days = (to.getTime() - from.getTime()) / 86400000 + 1;
    if (days < 1 || days > 366)
      throw new BadRequestException('Selecciona un rango válido de hasta 366 días.');
    const [row] = await this.prisma.$queryRaw<{ report: CashFlow }[]>`
      WITH movements AS (
        SELECT id,payment_date,payment_method_id,type,amount FROM payments
        WHERE payment_date BETWEEN ${dto.dateFrom}::date AND ${dto.dateTo}::date
      ), allocations AS (
        SELECT m.id,m.type,pa.amount,ar.concept::text AS concept,
          COALESCE(c.academic_period_id,ex.academic_period_id) AS period_id
        FROM movements m INNER JOIN payment_allocations pa ON pa.payment_id=m.id
        INNER JOIN accounts_receivable ar ON ar.id=pa.account_receivable_id
        LEFT JOIN enrollments e ON e.id=ar.enrollment_id LEFT JOIN cycles c ON c.id=e.cycle_id
        LEFT JOIN exam_participants ep ON ep.id=ar.exam_participant_id LEFT JOIN exams ex ON ex.id=ep.exam_id
      ), grouped AS (
        SELECT CASE WHEN GROUPING(payment_date)=0 THEN 'daily' WHEN GROUPING(payment_method_id)=0 THEN 'method' ELSE 'total' END AS category,
          payment_date::text AS label,payment_method_id AS id,
          COALESCE(SUM(amount) FILTER (WHERE type='PAYMENT'),0) AS income,
          COALESCE(SUM(amount) FILTER (WHERE type='REVERSAL'),0) AS reversals
        FROM movements GROUP BY GROUPING SETS ((payment_date),(payment_method_id),())
        UNION ALL
        SELECT 'monthly',TO_CHAR(payment_date,'YYYY-MM'),NULL,
          COALESCE(SUM(amount) FILTER (WHERE type='PAYMENT'),0),COALESCE(SUM(amount) FILTER (WHERE type='REVERSAL'),0)
        FROM movements GROUP BY 2
        UNION ALL
        SELECT CASE WHEN GROUPING(concept)=0 THEN 'concept' ELSE 'period' END,concept,period_id,
          COALESCE(SUM(amount) FILTER (WHERE type='PAYMENT'),0),COALESCE(SUM(amount) FILTER (WHERE type='REVERSAL'),0)
        FROM allocations GROUP BY GROUPING SETS ((concept),(period_id))
      ), formatted AS (
        SELECT g.*,JSONB_BUILD_OBJECT('income',ROUND(income,2)::text,'reversals',ROUND(reversals,2)::text,'net',ROUND(income-reversals,2)::text) AS amounts
        FROM grouped g
      ), allocated AS (
        SELECT COALESCE(SUM(amount) FILTER (WHERE type='PAYMENT'),0) AS income,COALESCE(SUM(amount) FILTER (WHERE type='REVERSAL'),0) AS reversals FROM allocations
      )
      SELECT JSONB_BUILD_OBJECT('totals',t.amounts,
        'daily',COALESCE((SELECT JSONB_AGG(amounts||JSONB_BUILD_OBJECT('date',label) ORDER BY label) FROM formatted WHERE category='daily'),'[]'::jsonb),
        'monthly',COALESCE((SELECT JSONB_AGG(amounts||JSONB_BUILD_OBJECT('month',label) ORDER BY label) FROM formatted WHERE category='monthly'),'[]'::jsonb),
        'methods',COALESCE((SELECT JSONB_AGG(f.amounts||JSONB_BUILD_OBJECT('id',f.id,'name',pm.name) ORDER BY pm.name) FROM formatted f JOIN payment_methods pm ON pm.id=f.id WHERE f.category='method'),'[]'::jsonb),
        'concepts',COALESCE((SELECT JSONB_AGG(amounts||JSONB_BUILD_OBJECT('concept',label) ORDER BY label) FROM formatted WHERE category='concept'),'[]'::jsonb),
        'periods',COALESCE((SELECT JSONB_AGG(f.amounts||JSONB_BUILD_OBJECT('id',f.id,'name',COALESCE(ap.code,'Sin periodo')) ORDER BY ap.code) FROM formatted f LEFT JOIN academic_periods ap ON ap.id=f.id WHERE f.category='period'),'[]'::jsonb),
        'unallocated',JSONB_BUILD_OBJECT('income',ROUND(t.income-a.income,2)::text,'reversals',ROUND(t.reversals-a.reversals,2)::text,'net',ROUND(t.income-a.income-t.reversals+a.reversals,2)::text)) AS report
      FROM formatted t CROSS JOIN allocated a WHERE t.category='total'`;
    return { ...dto, ...row.report };
  }

  async getOverdue(dto: OverdueReportDto) {
    const asOf = formatDateOnly(todayDateOnly());
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const terms = dto.search?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
    const search = terms.length
      ? Prisma.sql`AND ${Prisma.join(
          terms.map(
            (term) =>
              Prisma.sql`STRPOS(LOWER(CONCAT_WS(' ',s.code,s.dni,s.first_names,s.last_names)),${term})>0`,
          ),
          ' AND ',
        )}`
      : Prisma.empty;
    const [row] = await this.prisma.$queryRaw<
      { total: number; data: OverdueRow[]; exists: boolean }[]
    >`
      WITH ${this.balances(dto.academicPeriodId, asOf)}, debtors AS (
        SELECT s.id AS student_id,s.code,s.first_names,s.last_names,s.dni,SUM(b.overdue) AS amount,
          COUNT(*)::int AS obligations,MIN(b.due_date) AS oldest_due_date,MAX(b.days_overdue) AS days_overdue
        FROM balances b INNER JOIN students s ON s.id=b.student_id WHERE b.overdue>0 ${search}
        GROUP BY s.id,s.code,s.first_names,s.last_names,s.dni
      ), paginated AS (
        SELECT * FROM debtors ORDER BY amount DESC,student_id LIMIT ${limit} OFFSET ${(page - 1) * limit}
      ) SELECT (SELECT COUNT(*)::int FROM debtors) AS total,
        COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('studentId',student_id,'code',code,'firstNames',first_names,'lastNames',last_names,
          'dni',dni,'amount',ROUND(amount,2)::text,'obligations',obligations,'oldestDueDate',oldest_due_date,'daysOverdue',days_overdue)
          ORDER BY amount DESC,student_id) FROM paginated),'[]'::jsonb) AS data,
        ${dto.academicPeriodId === undefined ? Prisma.sql`TRUE` : Prisma.sql`EXISTS (SELECT 1 FROM academic_periods WHERE id=${dto.academicPeriodId})`} AS "exists"`;
    if (!row.exists) throw new NotFoundException('El periodo académico no existe.');
    const totalPages = Math.ceil(row.total / limit);
    return {
      asOf,
      data: row.data,
      meta: {
        page,
        limit,
        total: row.total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }
}
