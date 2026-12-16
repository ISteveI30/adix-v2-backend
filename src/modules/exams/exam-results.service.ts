import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { QueryExamResultsDto, SaveExamVacanciesDto } from './dto/exam-results.dto';
import { classifyVacancy } from './exam-vacancy.util';
import { validateExamScoring } from './exam-score.util';
import { formatDateOnly } from '../../common/utils/date.util';

type ResultRow = {
  participantId: number;
  studentId: number;
  code: string;
  firstNames: string;
  lastNames: string;
  participantType: 'INTERNAL' | 'EXTERNAL';
  cycleId: number | null;
  cycleGroupId: number | null;
  areaId: number | null;
  careerId: number | null;
  cycleName: string | null;
  groupName: string | null;
  areaName: string | null;
  careerName: string | null;
  correctAnswers: number;
  incorrectAnswers: number;
  blankAnswers: number;
  score: string;
  rank: number;
  careerRank: number | null;
  careerTieCount: number;
  vacancies: number | null;
};

type ResultsQuery = { total: number; rankedCount: number; data: ResultRow[] };

const vacancySelect = {
  careerId: true,
  vacancies: true,
  career: { select: { id: true, name: true, areaId: true, isActive: true } },
} satisfies Prisma.ExamCareerVacancySelect;

@Injectable()
export class ExamResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async findResults(examId: number, dto: QueryExamResultsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const conditions: Prisma.Sql[] = [];
    if (dto.cycleId != null) conditions.push(Prisma.sql`r.cycle_id = ${dto.cycleId}`);
    if (dto.cycleGroupId != null)
      conditions.push(Prisma.sql`r.cycle_group_id = ${dto.cycleGroupId}`);
    if (dto.areaId != null) conditions.push(Prisma.sql`r.area_id = ${dto.areaId}`);
    if (dto.careerId != null) conditions.push(Prisma.sql`r.career_id = ${dto.careerId}`);
    if (dto.participantType != null)
      conditions.push(
        Prisma.sql`r.participant_type = ${dto.participantType}::exam_participant_type`,
      );
    for (const term of (dto.search ?? '').trim().split(/\s+/).filter(Boolean)) {
      conditions.push(
        Prisma.sql`strpos(lower(concat_ws(' ', s.code, s.first_names, s.last_names, s.dni)), lower(${term})) > 0`,
      );
    }
    const filter = conditions.length
      ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
      : Prisma.empty;

    return this.prisma.$transaction(
      async (tx) => {
        const exam = await tx.exam.findUnique({
          where: { id: examId },
          select: {
            id: true,
            title: true,
            status: true,
            examDate: true,
            totalQuestions: true,
            pointsPerCorrect: true,
            pointsPerIncorrect: true,
            pointsPerBlank: true,
          },
        });
        if (!exam) throw new NotFoundException('La evaluación no existe.');
        if (!['COMPLETED', 'CLOSED'].includes(exam.status)) {
          throw new ConflictException(
            'Los resultados están disponibles desde la etapa de calificación.',
          );
        }
        const [result] = await tx.$queryRaw<ResultsQuery[]>(Prisma.sql`
        WITH ranked AS (
          SELECT ep.id, ep.student_id, ep.participant_type, ep.cycle_id, ep.cycle_group_id,
            ep.area_id, ep.career_id, ep.correct_answers, ep.incorrect_answers, ep.blank_answers, ep.score,
            RANK() OVER (ORDER BY ep.score DESC)::int AS rank,
            CASE WHEN ep.career_id IS NOT NULL THEN RANK() OVER (PARTITION BY ep.career_id ORDER BY ep.score DESC)::int END AS career_rank,
            COUNT(*) OVER (PARTITION BY ep.career_id, ep.score)::int AS career_tie_count
          FROM exam_participants ep
          WHERE ep.exam_id = ${examId} AND ep.status = 'ATTENDED' AND ep.score IS NOT NULL
            AND ep.correct_answers IS NOT NULL AND ep.incorrect_answers IS NOT NULL
            AND ep.blank_answers IS NOT NULL AND ep.graded_at IS NOT NULL AND ep.graded_by IS NOT NULL
        ), filtered AS (
          SELECT r.id AS "participantId", r.student_id AS "studentId", s.code,
            s.first_names AS "firstNames", s.last_names AS "lastNames", r.participant_type AS "participantType",
            r.cycle_id AS "cycleId", r.cycle_group_id AS "cycleGroupId", r.area_id AS "areaId", r.career_id AS "careerId",
            r.correct_answers AS "correctAnswers", r.incorrect_answers AS "incorrectAnswers", r.blank_answers AS "blankAnswers",
            r.score::text AS score, r.rank, r.career_rank AS "careerRank", r.career_tie_count AS "careerTieCount"
          FROM ranked r JOIN students s ON s.id = r.student_id
          ${filter}
        ), paginated AS (
          SELECT f.*, c.name AS "cycleName", g.name AS "groupName", a.name AS "areaName", k.name AS "careerName", v.vacancies
          FROM filtered f
          LEFT JOIN cycles c ON c.id = f."cycleId"
          LEFT JOIN cycle_groups g ON g.id = f."cycleGroupId"
          LEFT JOIN areas a ON a.id = f."areaId"
          LEFT JOIN careers k ON k.id = f."careerId"
          LEFT JOIN exam_career_vacancies v ON v.exam_id = ${examId} AND v.career_id = f."careerId"
          ORDER BY f.rank, f."participantId"
          LIMIT ${limit} OFFSET ${(page - 1) * limit}
        )
        SELECT (SELECT COUNT(*)::int FROM filtered) AS total,
          (SELECT COUNT(*)::int FROM ranked) AS "rankedCount",
          COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.rank, p."participantId") FROM paginated p), '[]'::jsonb) AS data
      `);
        const counts = await tx.examParticipant.groupBy({
          by: ['status'],
          where: { examId },
          _count: { _all: true },
        });
        const count = (status: string) =>
          counts.find((item) => item.status === status)?._count._all ?? 0;
        const totalPages = Math.ceil(result.total / limit);
        return {
          exam: {
            id: exam.id,
            title: exam.title,
            status: exam.status,
            examDate: formatDateOnly(exam.examDate),
            totalQuestions: exam.totalQuestions,
            maximumScore: validateExamScoring(exam).maximum.toFixed(4),
          },
          provisional: exam.status !== 'CLOSED',
          summary: {
            ranked: result.rankedCount,
            pending: count('REGISTERED') + count('ATTENDED') - result.rankedCount,
            absent: count('ABSENT'),
            cancelled: count('CANCELLED'),
          },
          data: result.data.map((row) => ({
            ...row,
            simulationStatus: classifyVacancy(row.careerRank, row.careerTieCount, row.vacancies),
          })),
          meta: {
            page,
            limit,
            total: result.total,
            totalPages,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1,
          },
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async findVacancies(examId: number) {
    const exam = await this.prisma.exam.findUnique({
      where: { id: examId },
      select: {
        id: true,
        status: true,
        vacancies: { select: vacancySelect, orderBy: { careerId: 'asc' } },
      },
    });
    if (!exam) throw new NotFoundException('La evaluación no existe.');
    return { examId, status: exam.status, vacancies: exam.vacancies };
  }

  async saveVacancies(examId: number, dto: SaveExamVacanciesDto, userId: string) {
    const ids = dto.vacancies.map((item) => item.careerId);
    if (
      new Set(ids).size !== ids.length ||
      dto.vacancies.some(
        (item) =>
          !Number.isInteger(item.vacancies) || item.vacancies < 1 || item.vacancies > 2147483647,
      )
    ) {
      throw new BadRequestException(
        'Las vacantes deben ser positivas y las carreras no pueden repetirse.',
      );
    }
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const exam = await tx.exam.findUnique({
            where: { id: examId },
            select: { status: true, simulateAdmission: true },
          });
          if (!exam) throw new NotFoundException('La evaluación no existe.');
          if (!['PLANNED', 'OPEN', 'COMPLETED'].includes(exam.status)) {
            throw new ConflictException('La configuración de vacantes está bloqueada.');
          }
          const previous = await tx.examCareerVacancy.findMany({
            where: { examId },
            select: { careerId: true, vacancies: true },
            orderBy: { careerId: 'asc' },
          });
          const next = dto.vacancies
            .map(({ careerId, vacancies }) => ({ careerId, vacancies }))
            .sort((a, b) => a.careerId - b.careerId);
          if (
            exam.simulateAdmission === next.length > 0 &&
            JSON.stringify(previous) === JSON.stringify(next)
          )
            return { examId, vacancies: previous };
          const careers = await tx.career.findMany({
            where: { id: { in: ids } },
            select: { id: true, isActive: true },
          });
          const previousIds = new Set(previous.map((item) => item.careerId));
          if (
            careers.length !== ids.length ||
            careers.some((item) => !item.isActive && !previousIds.has(item.id))
          ) {
            throw new BadRequestException('Una carrera no existe o está inactiva.');
          }
          // Update the parent so concurrent status transitions conflict with this change.
          await tx.exam.update({
            where: { id: examId },
            data: { updatedAt: new Date(), simulateAdmission: next.length > 0 },
            select: { id: true },
          });
          await tx.examCareerVacancy.deleteMany({ where: { examId } });
          if (next.length)
            await tx.examCareerVacancy.createMany({
              data: next.map((item) => ({ examId, ...item })),
            });
          await this.audit.log(
            {
              module: 'EXAMS',
              action: 'UPDATE',
              entity: 'ExamCareerVacancy',
              entityId: examId,
              previousData: { vacancies: previous },
              newData: { vacancies: next },
              description: 'Configuración de vacantes simuladas.',
              performedBy: userId,
            },
            tx,
          );
          return { examId, vacancies: next };
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2034', 'P2002'].includes(error.code)
      ) {
        throw new ConflictException(
          'La evaluación cambió durante la operación. Vuelve a consultar.',
        );
      }
      throw error;
    }
  }
}
