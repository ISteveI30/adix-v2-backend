import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { getPagination, paginate } from '../../common/utils/pagination.util';
import { QueryExamHistoryDto } from './dto/exam-history.dto';
import { validateExamScoring } from './exam-score.util';
import { formatDateOnly } from '../../common/utils/date.util';

type HistoryRank = { examId: number; rank: number; rankedCount: number };

@Injectable()
export class ExamHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async findHistory(studentId: number, dto: QueryExamHistoryDto) {
    const { page, limit, skip, take } = getPagination(dto);
    const where: Prisma.ExamParticipantWhereInput = {
      studentId,
      status: { not: 'CANCELLED' },
      exam: {
        status: { in: ['COMPLETED', 'CLOSED'] },
        academicPeriodId: dto.academicPeriodId,
        examType: dto.examType,
        ...(dto.search?.trim()
          ? { title: { contains: dto.search.trim(), mode: 'insensitive' } }
          : {}),
      },
    };

    return this.prisma.$transaction(
      async (tx) => {
        const student = await tx.student.findUnique({
          where: { id: studentId },
          select: { id: true, code: true, firstNames: true, lastNames: true, isExternal: true },
        });
        if (!student) {
          throw new NotFoundException('El estudiante no existe.');
        }

        const total = await tx.examParticipant.count({ where });
        const records = await tx.examParticipant.findMany({
          where,
          skip,
          take,
          orderBy: [{ exam: { examDate: 'desc' } }, { id: 'desc' }],
          select: {
            id: true,
            examId: true,
            participantType: true,
            status: true,
            correctAnswers: true,
            incorrectAnswers: true,
            blankAnswers: true,
            score: true,
            gradedAt: true,
            cycle: { select: { id: true, name: true } },
            cycleGroup: { select: { id: true, name: true } },
            exam: {
              select: {
                id: true,
                title: true,
                examType: true,
                examDate: true,
                status: true,
                totalQuestions: true,
                pointsPerCorrect: true,
                pointsPerIncorrect: true,
                pointsPerBlank: true,
                academicPeriod: { select: { id: true, code: true } },
                subject: { select: { id: true, name: true } },
              },
            },
          },
        });

        // Calculate positions against the complete cohort, not just this student.
        // Only exams on the requested page are scanned.
        const ranks = records.length
          ? await tx.$queryRaw<HistoryRank[]>(Prisma.sql`
        WITH ranked AS (
          SELECT ep.exam_id, ep.student_id,
            RANK() OVER (PARTITION BY ep.exam_id ORDER BY ep.score DESC)::int AS rank,
            COUNT(*) OVER (PARTITION BY ep.exam_id)::int AS ranked_count
          FROM exam_participants ep
          WHERE ep.exam_id IN (${Prisma.join(records.map((record) => record.examId))})
            AND ep.status = 'ATTENDED' AND ep.score IS NOT NULL
            AND ep.correct_answers IS NOT NULL AND ep.incorrect_answers IS NOT NULL
            AND ep.blank_answers IS NOT NULL AND ep.graded_at IS NOT NULL AND ep.graded_by IS NOT NULL
        )
        SELECT exam_id AS "examId", rank, ranked_count AS "rankedCount"
        FROM ranked WHERE student_id = ${studentId}
      `)
          : [];
        const ranksByExam = new Map(ranks.map((row) => [row.examId, row]));
        const data = records.map((record) => {
          const { exam, score, correctAnswers, incorrectAnswers, blankAnswers, ...participant } =
            record;
          const rank = ranksByExam.get(exam.id);
          const resultStatus = rank ? 'GRADED' : record.status === 'ABSENT' ? 'ABSENT' : 'PENDING';
          return {
            ...participant,
            resultStatus,
            correctAnswers: rank ? correctAnswers : null,
            incorrectAnswers: rank ? incorrectAnswers : null,
            blankAnswers: rank ? blankAnswers : null,
            score: rank ? (score?.toFixed(4) ?? null) : null,
            maximumScore: validateExamScoring(exam).maximum.toFixed(4),
            rank: rank?.rank ?? null,
            rankedCount: rank?.rankedCount ?? null,
            provisional: exam.status !== 'CLOSED',
            exam: {
              id: exam.id,
              title: exam.title,
              examType: exam.examType,
              examDate: formatDateOnly(exam.examDate),
              status: exam.status,
              totalQuestions: exam.totalQuestions,
              academicPeriod: exam.academicPeriod,
              subject: exam.subject,
            },
          };
        });
        return { student, ...paginate(data, total, page, limit) };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
