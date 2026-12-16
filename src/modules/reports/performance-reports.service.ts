import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PerformanceReportDto, PerformanceRiskDto } from './dto/performance-report.dto';

type Metrics = {
  registered: number;
  graded: number;
  absent: number;
  pending: number;
  students: number;
  comparableGrades: number;
  averagePercent: number | null;
  participationRate: number | null;
};
type Overview = {
  totals: Metrics & { exams: number; provisionalExams: number; atRisk: number };
  exams: (Metrics & { examId: number; title: string; date: string; status: string })[];
  groups: (Metrics & {
    cycleId: number | null;
    cycle: string;
    groupId: number | null;
    group: string;
    participantType: string;
  })[];
  subjects: (Metrics & { subjectId: number | null; subject: string })[];
  simulation: { reached: number; tiedAtCutoff: number; notReached: number; notConfigured: number };
};
type RiskRow = {
  studentId: number;
  code: string;
  firstNames: string;
  lastNames: string;
  grades: number;
  averagePercent: number;
  firstPercent: number;
  lastPercent: number;
  changePoints: number;
};

@Injectable()
export class PerformanceReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private scoped(dto: PerformanceReportDto) {
    return Prisma.sql`
      selected_exams AS (
        SELECT id,title,exam_date,status,subject_id,exam_type,
          total_questions * GREATEST(points_per_correct,points_per_blank) AS maximum
        FROM exams WHERE academic_period_id=${dto.academicPeriodId}
          AND (status='CLOSED' OR (${dto.resultScope ?? 'FINAL'}='ALL' AND status='COMPLETED'))
          ${dto.examType ? Prisma.sql`AND exam_type::text=${dto.examType}` : Prisma.empty}
      ), all_results AS (
        SELECT p.*,e.maximum,e.exam_date,e.exam_type,e.subject_id,
          (p.status='ATTENDED' AND p.score IS NOT NULL AND p.correct_answers IS NOT NULL
            AND p.incorrect_answers IS NOT NULL AND p.blank_answers IS NOT NULL
            AND p.graded_at IS NOT NULL AND p.graded_by IS NOT NULL) AS graded
        FROM selected_exams e JOIN exam_participants p ON p.exam_id=e.id
        WHERE p.status<>'CANCELLED'
      ), ranked AS (
        SELECT id,RANK() OVER(PARTITION BY exam_id,career_id ORDER BY score DESC) AS career_rank,
          COUNT(*) OVER(PARTITION BY exam_id,career_id,score) AS tied_count
        FROM all_results WHERE graded AND exam_type='MOCK'
      ), records AS (
        SELECT p.id,p.exam_id,p.student_id,p.status,p.graded,p.exam_date,p.subject_id,p.cycle_id,p.cycle_group_id,p.participant_type,
          CASE WHEN p.graded THEN 100*p.score/NULLIF(p.maximum,0) END AS percent,
          CASE WHEN p.exam_type='MOCK' AND p.graded THEN CASE
            WHEN v.vacancies IS NULL OR p.career_id IS NULL THEN 'NOT_CONFIGURED'
            WHEN r.career_rank>v.vacancies THEN 'NOT_REACHED'
            WHEN r.career_rank+r.tied_count-1>v.vacancies THEN 'TIED_AT_CUTOFF'
            ELSE 'REACHED' END END AS simulation_status
        FROM all_results p LEFT JOIN ranked r ON r.id=p.id
        LEFT JOIN exam_career_vacancies v ON v.exam_id=p.exam_id AND v.career_id=p.career_id
        ${dto.participantType ? Prisma.sql`WHERE p.participant_type::text=${dto.participantType}` : Prisma.empty}
      ), ordered_grades AS (
        SELECT student_id,percent,ROW_NUMBER() OVER(PARTITION BY student_id ORDER BY exam_date,exam_id) AS first_order,
          ROW_NUMBER() OVER(PARTITION BY student_id ORDER BY exam_date DESC,exam_id DESC) AS last_order
        FROM records WHERE percent IS NOT NULL AND participant_type='INTERNAL'
      ), risk AS (
        SELECT student_id,COUNT(*)::int AS grades,AVG(percent) AS average_percent,
          MAX(percent) FILTER(WHERE first_order=1) AS first_percent,
          MAX(percent) FILTER(WHERE last_order=1) AS last_percent
        FROM ordered_grades GROUP BY student_id
        HAVING COUNT(*)>=${dto.minGrades ?? 2} AND AVG(percent)<${dto.threshold ?? 50}
      )`;
  }

  async getOverview(dto: PerformanceReportDto) {
    const [row] = await this.prisma.$queryRaw<{ report: Overview }[]>`
      WITH ${this.scoped(dto)}, grouped AS (
        SELECT CASE WHEN GROUPING(exam_id)=0 THEN 'exam' WHEN GROUPING(participant_type)=0 THEN 'group'
          WHEN GROUPING(subject_id)=0 THEN 'subject' ELSE 'total' END AS category,
          exam_id,cycle_id,cycle_group_id,participant_type,subject_id,
          COUNT(*)::int AS registered,COUNT(*) FILTER(WHERE graded)::int AS graded,
          COUNT(*) FILTER(WHERE status='ABSENT')::int AS absent,COUNT(DISTINCT student_id)::int AS students,
          COUNT(percent)::int AS comparable,ROUND(AVG(percent),2) AS average_percent
        FROM records GROUP BY GROUPING SETS((),(exam_id),(cycle_id,cycle_group_id,participant_type),(subject_id))
      ), formatted AS (
        SELECT *,JSONB_BUILD_OBJECT('registered',registered,'graded',graded,'absent',absent,
          'pending',registered-graded-absent,'students',students,'comparableGrades',comparable,
          'averagePercent',average_percent,'participationRate',ROUND(100.0*graded/NULLIF(graded+absent,0),2)) AS metrics
        FROM grouped
      ), exam_rows AS (
        SELECT e.id,e.title,e.exam_date,e.status,COALESCE(f.metrics,JSONB_BUILD_OBJECT('registered',0,'graded',0,'absent',0,
          'pending',0,'students',0,'comparableGrades',0,'averagePercent',NULL,'participationRate',NULL)) AS metrics
        FROM selected_exams e LEFT JOIN formatted f ON f.category='exam' AND f.exam_id=e.id
      )
      SELECT JSONB_BUILD_OBJECT(
        'totals',t.metrics || JSONB_BUILD_OBJECT('exams',(SELECT COUNT(*)::int FROM selected_exams),
          'provisionalExams',(SELECT COUNT(*)::int FROM selected_exams WHERE status='COMPLETED'),
          'atRisk',(SELECT COUNT(*)::int FROM risk)),
        'exams',COALESCE((SELECT JSONB_AGG(metrics || JSONB_BUILD_OBJECT('examId',id,'title',title,'date',exam_date,'status',status) ORDER BY exam_date,id) FROM exam_rows),'[]'::jsonb),
        'groups',COALESCE((SELECT JSONB_AGG(f.metrics || JSONB_BUILD_OBJECT('cycleId',f.cycle_id,'cycle',COALESCE(c.name,'Sin ciclo'),
          'groupId',f.cycle_group_id,'group',COALESCE(g.name,'Sin grupo'),'participantType',f.participant_type)
          ORDER BY c.name,g.name,f.participant_type,f.cycle_id,f.cycle_group_id)
          FROM formatted f LEFT JOIN cycles c ON c.id=f.cycle_id LEFT JOIN cycle_groups g ON g.id=f.cycle_group_id WHERE f.category='group'),'[]'::jsonb),
        'subjects',COALESCE((SELECT JSONB_AGG(f.metrics || JSONB_BUILD_OBJECT('subjectId',f.subject_id,'subject',COALESCE(s.name,'General'))
          ORDER BY s.name,f.subject_id) FROM formatted f LEFT JOIN subjects s ON s.id=f.subject_id WHERE f.category='subject'),'[]'::jsonb),
        'simulation',(SELECT JSONB_BUILD_OBJECT('reached',COUNT(*) FILTER(WHERE simulation_status='REACHED'),
          'tiedAtCutoff',COUNT(*) FILTER(WHERE simulation_status='TIED_AT_CUTOFF'),
          'notReached',COUNT(*) FILTER(WHERE simulation_status='NOT_REACHED'),
          'notConfigured',COUNT(*) FILTER(WHERE simulation_status='NOT_CONFIGURED')) FROM records)
      ) AS report FROM formatted t WHERE t.category='total'
        AND EXISTS(SELECT 1 FROM academic_periods WHERE id=${dto.academicPeriodId})`;
    if (!row) throw new NotFoundException('El periodo académico no existe.');
    return {
      academicPeriodId: dto.academicPeriodId,
      resultScope: dto.resultScope ?? 'FINAL',
      threshold: dto.threshold ?? 50,
      minGrades: dto.minGrades ?? 2,
      ...row.report,
    };
  }

  async getRisk(dto: PerformanceRiskDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const [row] = await this.prisma.$queryRaw<
      { total: number; data: RiskRow[]; exists: boolean }[]
    >`
      WITH ${this.scoped(dto)}, paginated AS (
        SELECT r.*,s.code,s.first_names,s.last_names FROM risk r JOIN students s ON s.id=r.student_id
        ORDER BY average_percent,student_id LIMIT ${limit} OFFSET ${(page - 1) * limit}
      ) SELECT (SELECT COUNT(*)::int FROM risk) AS total,
        COALESCE((SELECT JSONB_AGG(JSONB_BUILD_OBJECT('studentId',student_id,'code',code,'firstNames',first_names,'lastNames',last_names,
          'grades',grades,'averagePercent',ROUND(average_percent,2),'firstPercent',ROUND(first_percent,2),
          'lastPercent',ROUND(last_percent,2),'changePoints',ROUND(last_percent-first_percent,2)) ORDER BY average_percent,student_id)
          FROM paginated),'[]'::jsonb) AS data,
        EXISTS(SELECT 1 FROM academic_periods WHERE id=${dto.academicPeriodId}) AS "exists"`;
    if (!row.exists) throw new NotFoundException('El periodo académico no existe.');
    const totalPages = Math.ceil(row.total / limit);
    return {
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
