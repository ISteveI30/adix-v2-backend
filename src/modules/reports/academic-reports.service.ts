import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { formatDateOnly, todayDateOnly } from '../../common/utils/date.util';
import { AcademicReportDto } from './dto/academic-report.dto';

type AcademicOverview = {
  period: {
    id: number;
    code: string;
    name: string;
    status: string;
    startDate: string;
    endDate: string;
  };
  students: {
    total: number;
    newStudents: number;
    returningStudents: number;
    active: number;
    finished: number;
    withdrawn: number;
    transferred: number;
  };
  enrollments: { total: number; cancelled: number; transferred: number };
  interested: {
    total: number;
    active: number;
    converted: number;
    archived: number;
    conversionRate: number | null;
  };
  monthly: { month: string; students: number; newStudents: number; returningStudents: number }[];
  careers: { careerId: number | null; career: string; area: string | null; students: number }[];
  cycles: {
    cycleId: number;
    cycle: string;
    students: number;
    active: number;
    finished: number;
    withdrawn: number;
    transferred: number;
  }[];
  groups: {
    cycleId: number;
    cycle: string;
    groupId: number;
    group: string;
    classroom: string | null;
    classroomCapacity: number | null;
    activeStudents: number;
    occupancyPercent: number | null;
  }[];
  unassignedActiveStudents: number;
};

@Injectable()
export class AcademicReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(dto: AcademicReportDto) {
    const asOf = formatDateOnly(todayDateOnly());
    const [row] = await this.prisma.$queryRaw<{ report: AcademicOverview }[]>`
      WITH period AS (
        SELECT id, code, name, status, start_date, end_date
        FROM academic_periods WHERE id = ${dto.academicPeriodId}
      ), scoped AS (
        SELECT e.id, e.student_id, e.cycle_id, e.cycle_group_id, e.career_id,
               e.enrollment_date, e.start_date, e.end_date, e.status
        FROM period p
        JOIN cycles c ON c.academic_period_id = p.id
        JOIN enrollments e ON e.cycle_id = c.id
        WHERE e.enrollment_date <= ${asOf}::date
      ), valid AS (
        SELECT * FROM scoped WHERE status <> 'CANCELLED'
      ), latest AS (
        SELECT DISTINCT ON (student_id) student_id, career_id, status, cycle_id, cycle_group_id, start_date, end_date
        FROM valid ORDER BY student_id, enrollment_date DESC, id DESC
      ), first_entries AS (
        SELECT student_id, MIN(enrollment_date) AS entry_date
        FROM valid GROUP BY student_id
      ), cohort AS (
        SELECT f.*, EXISTS (
          SELECT 1 FROM enrollments previous
          JOIN cycles pc ON pc.id = previous.cycle_id
          JOIN academic_periods pp ON pp.id = pc.academic_period_id
          CROSS JOIN period p
          WHERE previous.student_id = f.student_id
            AND pp.start_date < p.start_date
            AND previous.enrollment_date <= f.entry_date
            AND previous.status <> 'CANCELLED'
        ) AS is_returning
        FROM first_entries f
      ), active_now AS (
        SELECT student_id, cycle_id, cycle_group_id FROM latest
        WHERE status = 'ACTIVE' AND ${asOf}::date BETWEEN start_date AND end_date
      ), group_counts AS (
        SELECT cycle_group_id, COUNT(*)::int AS students
        FROM active_now WHERE cycle_group_id IS NOT NULL GROUP BY cycle_group_id
      ), group_rows AS (
        SELECT c.id AS "cycleId", c.name AS cycle, g.id AS "groupId", g.name AS "group",
               cl.name AS classroom, cl.capacity AS "classroomCapacity",
               COALESCE(gc.students, 0) AS "activeStudents",
               CASE WHEN cl.capacity > 0 THEN ROUND(100.0 * COALESCE(gc.students, 0) / cl.capacity, 2) END AS "occupancyPercent"
        FROM period p JOIN cycles c ON c.academic_period_id = p.id
        JOIN cycle_groups g ON g.cycle_id = c.id
        LEFT JOIN classrooms cl ON cl.id = g.classroom_id
        LEFT JOIN group_counts gc ON gc.cycle_group_id = g.id
        WHERE g.is_active AND c.status = 'ACTIVE'
          AND ${asOf}::date BETWEEN c.start_date AND c.end_date
      ), cycle_rows AS (
        SELECT c.id AS "cycleId", c.name AS cycle, COUNT(l.student_id)::int AS students,
               COUNT(l.student_id) FILTER (WHERE l.status = 'ACTIVE')::int AS active,
               COUNT(l.student_id) FILTER (WHERE l.status = 'FINISHED')::int AS finished,
               COUNT(l.student_id) FILTER (WHERE l.status = 'WITHDRAWN')::int AS withdrawn,
               COUNT(l.student_id) FILTER (WHERE l.status = 'TRANSFERRED')::int AS transferred
        FROM period p JOIN cycles c ON c.academic_period_id = p.id
        LEFT JOIN latest l ON l.cycle_id = c.id GROUP BY c.id, c.name
      ), career_rows AS (
        SELECT ca.id AS "careerId", COALESCE(ca.name, 'Sin carrera') AS career,
               a.name AS area, COUNT(*)::int AS students
        FROM latest l LEFT JOIN careers ca ON ca.id = l.career_id
        LEFT JOIN areas a ON a.id = ca.area_id
        GROUP BY ca.id, ca.name, a.name
      ), monthly_rows AS (
        SELECT TO_CHAR(entry_date, 'YYYY-MM') AS month, COUNT(*)::int AS students,
               COUNT(*) FILTER (WHERE NOT is_returning)::int AS "newStudents",
               COUNT(*) FILTER (WHERE is_returning)::int AS "returningStudents"
        FROM cohort GROUP BY TO_CHAR(entry_date, 'YYYY-MM')
      ), lead_counts AS (
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE i.status = 'ACTIVE')::int AS active,
               COUNT(*) FILTER (WHERE i.status = 'CONVERTED')::int AS converted,
               COUNT(*) FILTER (WHERE i.status = 'ARCHIVED')::int AS archived
        FROM interested i JOIN period p ON p.id = i.academic_period_id
        WHERE i.created_at < ((${asOf}::date + 1)::timestamp AT TIME ZONE 'America/Lima')
      )
      SELECT JSONB_BUILD_OBJECT(
        'period', JSONB_BUILD_OBJECT('id', p.id, 'code', p.code, 'name', p.name,
          'status', p.status, 'startDate', p.start_date, 'endDate', p.end_date),
        'students', (SELECT JSONB_BUILD_OBJECT(
          'total', COUNT(*)::int,
          'newStudents', COUNT(*) FILTER (WHERE NOT co.is_returning)::int,
          'returningStudents', COUNT(*) FILTER (WHERE co.is_returning)::int,
          'active', COUNT(*) FILTER (WHERE l.status = 'ACTIVE')::int,
          'finished', COUNT(*) FILTER (WHERE l.status = 'FINISHED')::int,
          'withdrawn', COUNT(*) FILTER (WHERE l.status = 'WITHDRAWN')::int,
          'transferred', COUNT(*) FILTER (WHERE l.status = 'TRANSFERRED')::int
        ) FROM latest l JOIN cohort co ON co.student_id = l.student_id),
        'enrollments', (SELECT JSONB_BUILD_OBJECT('total', COUNT(*)::int,
          'cancelled', COUNT(*) FILTER (WHERE status = 'CANCELLED')::int,
          'transferred', COUNT(*) FILTER (WHERE status = 'TRANSFERRED')::int) FROM scoped),
        'interested', (SELECT TO_JSONB(lc) || JSONB_BUILD_OBJECT('conversionRate',
          ROUND(100.0 * lc.converted / NULLIF(lc.total, 0), 2)) FROM lead_counts lc),
        'monthly', COALESCE((SELECT JSONB_AGG(m ORDER BY m.month) FROM monthly_rows m), '[]'::jsonb),
        'careers', COALESCE((SELECT JSONB_AGG(c ORDER BY c.students DESC, c.career, c."careerId") FROM career_rows c), '[]'::jsonb),
        'cycles', COALESCE((SELECT JSONB_AGG(c ORDER BY c.students DESC, c.cycle, c."cycleId") FROM cycle_rows c), '[]'::jsonb),
        'groups', COALESCE((SELECT JSONB_AGG(g ORDER BY g.cycle, g."group", g."groupId") FROM group_rows g), '[]'::jsonb),
        'unassignedActiveStudents', (SELECT COUNT(*)::int FROM active_now WHERE cycle_group_id IS NULL)
      ) AS report FROM period p
    `;

    if (!row) {
      throw new NotFoundException('El periodo académico no existe.');
    }

    return { asOf, ...row.report };
  }
}
