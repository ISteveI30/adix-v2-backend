import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { formatDateOnly, parseDateOnly, todayDateOnly } from '../../common/utils/date.util';
import { AttendanceReportDto, AttendanceRiskDto } from './dto/attendance-report.dto';

type Counts = {
  records: number;
  present: number;
  late: number;
  absent: number;
  recovered: number;
  justifiedAbsent: number;
  unresolvedAbsent: number;
  attendanceRate: number | null;
};
type Overview = {
  totals: Counts & {
    studentsWithRecords: number;
    activeStudents: number;
    activeWithoutRecords: number;
    atRisk: number;
  };
  daily: (Counts & { date: string })[];
  groups: (Counts & { cycleId: number; cycle: string; groupId: number | null; group: string })[];
};
type RiskRow = {
  studentId: number;
  code: string;
  firstNames: string;
  lastNames: string;
  cycle: string;
  group: string;
  records: number;
  unresolvedAbsent: number;
  lastAbsence: string;
};

@Injectable()
export class AttendanceReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private validateRange(dto: AttendanceReportDto) {
    const from = parseDateOnly(dto.dateFrom);
    const to = parseDateOnly(dto.dateTo);
    const today = todayDateOnly();
    const days = (to.getTime() - from.getTime()) / 86400000 + 1;
    if (!Number.isFinite(days) || days < 1 || days > 366 || to > today) {
      throw new BadRequestException(
        'Selecciona un rango válido de hasta 366 días, sin fechas futuras.',
      );
    }
    return formatDateOnly(today);
  }

  private scoped(dto: AttendanceReportDto, asOf: string) {
    return Prisma.sql`
      scoped AS (
        SELECT a.student_id, a.attendance_date, a.status, a.is_justified,
          c.id AS cycle_id, c.name AS cycle_name, g.id AS group_id,
          COALESCE(g.name, 'Sin grupo') AS group_name,
          (a.status = 'ABSENT' AND COALESCE(r.status = 'COMPLETED', FALSE)) AS recovered
        FROM cycles c
        JOIN enrollments e ON e.cycle_id = c.id
        JOIN attendances a ON a.enrollment_id = e.id
        LEFT JOIN cycle_groups g ON g.id = e.cycle_group_id
        LEFT JOIN attendance_recoveries r ON r.attendance_id = a.id
        WHERE c.academic_period_id = ${dto.academicPeriodId}
          AND e.status <> 'CANCELLED'
          AND a.attendance_date BETWEEN ${dto.dateFrom}::date AND ${dto.dateTo}::date
      ), records AS (
        SELECT *, (status = 'ABSENT' AND NOT recovered AND is_justified) AS justified_absent,
          (status = 'ABSENT' AND NOT recovered AND NOT is_justified) AS unresolved_absent
        FROM scoped
      ), active AS (
        SELECT e.student_id, c.name AS cycle_name, COALESCE(g.name,'Sin grupo') AS group_name
        FROM cycles c JOIN enrollments e ON e.cycle_id = c.id
        JOIN students s ON s.id = e.student_id
        LEFT JOIN cycle_groups g ON g.id = e.cycle_group_id
        WHERE c.academic_period_id = ${dto.academicPeriodId} AND e.status = 'ACTIVE'
          AND s.is_active AND e.start_date <= ${asOf}::date AND e.end_date >= ${asOf}::date
      ), risk AS (
        SELECT a.student_id,a.cycle_name,a.group_name,COUNT(*)::int AS records,
          COUNT(*) FILTER (WHERE r.unresolved_absent)::int AS unresolved,
          MAX(r.attendance_date) FILTER (WHERE r.unresolved_absent) AS last_absence
        FROM active a JOIN records r ON r.student_id = a.student_id
        GROUP BY a.student_id,a.cycle_name,a.group_name
        HAVING COUNT(*) FILTER (WHERE r.unresolved_absent) >= ${dto.minAbsences ?? 3}
      )`;
  }

  async getOverview(dto: AttendanceReportDto) {
    const asOf = this.validateRange(dto);
    const [row] = await this.prisma.$queryRaw<{ report: Overview }[]>`
      WITH ${this.scoped(dto, asOf)}, grouped AS (
        SELECT CASE WHEN GROUPING(attendance_date)=0 THEN 'daily'
          WHEN GROUPING(cycle_id)=0 THEN 'group' ELSE 'total' END AS category,
          attendance_date,cycle_id,cycle_name,group_id,group_name,
          COUNT(*)::int AS records,COUNT(DISTINCT student_id)::int AS students,
          COUNT(*) FILTER (WHERE status='PRESENT')::int AS present,
          COUNT(*) FILTER (WHERE status='LATE')::int AS late,
          COUNT(*) FILTER (WHERE status='ABSENT')::int AS absent,
          COUNT(*) FILTER (WHERE recovered)::int AS recovered,
          COUNT(*) FILTER (WHERE justified_absent)::int AS justified,
          COUNT(*) FILTER (WHERE unresolved_absent)::int AS unresolved
        FROM records GROUP BY GROUPING SETS ((),(attendance_date),(cycle_id,cycle_name,group_id,group_name))
      ), formatted AS (
        SELECT *,JSONB_BUILD_OBJECT('records',records,'present',present,'late',late,'absent',absent,
          'recovered',recovered,'justifiedAbsent',justified,'unresolvedAbsent',unresolved,
          'attendanceRate',ROUND(100.0*(present+late)/NULLIF(records,0),2)) AS counts
        FROM grouped
      )
      SELECT JSONB_BUILD_OBJECT(
        'totals',t.counts || JSONB_BUILD_OBJECT('studentsWithRecords',t.students,
          'activeStudents',(SELECT COUNT(*)::int FROM active),
          'activeWithoutRecords',(SELECT COUNT(*)::int FROM active a WHERE NOT EXISTS (SELECT 1 FROM records r WHERE r.student_id=a.student_id)),
          'atRisk',(SELECT COUNT(*)::int FROM risk)),
        'daily',COALESCE((SELECT JSONB_AGG(counts || JSONB_BUILD_OBJECT('date',attendance_date) ORDER BY attendance_date) FROM formatted WHERE category='daily'),'[]'::jsonb),
        'groups',COALESCE((SELECT JSONB_AGG(counts || JSONB_BUILD_OBJECT('cycleId',cycle_id,'cycle',cycle_name,'groupId',group_id,'group',group_name) ORDER BY cycle_name,group_name,group_id) FROM formatted WHERE category='group'),'[]'::jsonb)
      ) AS report FROM formatted t WHERE t.category='total'
        AND EXISTS (SELECT 1 FROM academic_periods WHERE id=${dto.academicPeriodId})`;
    if (!row) throw new NotFoundException('El periodo académico no existe.');
    return {
      academicPeriodId: dto.academicPeriodId,
      dateFrom: dto.dateFrom,
      dateTo: dto.dateTo,
      asOf,
      minAbsences: dto.minAbsences ?? 3,
      ...row.report,
    };
  }

  async getRisk(dto: AttendanceRiskDto) {
    const asOf = this.validateRange(dto);
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const [row] = await this.prisma.$queryRaw<
      { total: number; data: RiskRow[]; exists: boolean }[]
    >`
      WITH ${this.scoped(dto, asOf)}, paginated AS (
        SELECT r.*,s.code,s.first_names,s.last_names FROM risk r JOIN students s ON s.id=r.student_id
        ORDER BY unresolved DESC,last_absence DESC,student_id LIMIT ${limit} OFFSET ${(page - 1) * limit}
      ) SELECT (SELECT COUNT(*)::int FROM risk) AS total,
        COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('studentId',student_id,'code',code,
          'firstNames',first_names,'lastNames',last_names,'cycle',cycle_name,'group',group_name,
          'records',records,'unresolvedAbsent',unresolved,'lastAbsence',last_absence)
          ORDER BY unresolved DESC,last_absence DESC,student_id) FROM paginated),'[]'::jsonb) AS data,
        EXISTS (SELECT 1 FROM academic_periods WHERE id=${dto.academicPeriodId}) AS "exists"`;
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
