import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { SaveExamGradesDto } from './dto/exam-grade.dto';
import { prepareExamGrade } from './exam-grade.util';
import { isExamWriteConflict } from './exam-write-conflict.util';

const gradeSelect = {
  id: true,
  status: true,
  correctAnswers: true,
  incorrectAnswers: true,
  blankAnswers: true,
  score: true,
  gradedAt: true,
  gradedBy: true,
} satisfies Prisma.ExamParticipantSelect;

@Injectable()
export class ExamGradesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async save(examId: number, dto: SaveExamGradesDto, userId: string) {
    const ids = dto.items.map((item) => item.participantId);
    if (!ids.length || ids.length > 500 || new Set(ids).size !== ids.length) {
      throw new BadRequestException('Selecciona entre 1 y 500 participantes distintos.');
    }
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const exam = await tx.exam.findUnique({
            where: { id: examId },
            select: {
              status: true,
              totalQuestions: true,
              pointsPerCorrect: true,
              pointsPerIncorrect: true,
              pointsPerBlank: true,
            },
          });
          if (!exam) throw new NotFoundException('La evaluación no existe.');
          if (exam.status !== 'COMPLETED')
            throw new ConflictException('La evaluación debe estar en calificación.');
          const participants = await tx.examParticipant.findMany({
            where: { examId, id: { in: ids } },
            select: gradeSelect,
          });
          if (participants.length !== ids.length)
            throw new BadRequestException('Uno o más participantes no pertenecen a la evaluación.');
          const byId = new Map(participants.map((p) => [p.id, p]));
          const now = new Date();
          const changes = dto.items.flatMap((item) => {
            const current = byId.get(item.participantId)!;
            try {
              const next = prepareExamGrade(exam, current, item, dto.confirmed === true);
              return next ? [{ current, next }] : [];
            } catch (error) {
              if (error instanceof HttpException) {
                throw new HttpException(
                  {
                    message: `Participante ${item.participantId}: ${error.message}`,
                    participantId: item.participantId,
                  },
                  error.getStatus(),
                );
              }
              throw error;
            }
          });
          if (!changes.length) return { updated: 0, unchanged: ids.length };
          const values = changes.map(
            ({ current, next }) => Prisma.sql`(
          ${current.id}::integer, ${next.status}::exam_participant_status,
          ${next.correctAnswers}::integer, ${next.incorrectAnswers}::integer,
          ${next.blankAnswers}::integer, ${next.score}::numeric(12,4),
          ${next.status === 'ATTENDED' ? now : null}::timestamptz,
          ${next.status === 'ATTENDED' ? userId : null}::varchar(100)
        )`,
          );
          const updated = await tx.$executeRaw(Prisma.sql`
          UPDATE exam_participants AS p
          SET status = v.status, correct_answers = v.correct_answers,
              incorrect_answers = v.incorrect_answers, blank_answers = v.blank_answers,
              score = v.score, graded_at = v.graded_at, graded_by = v.graded_by,
              updated_at = ${now}::timestamptz
          FROM (VALUES ${Prisma.join(values)}) AS v(id, status, correct_answers, incorrect_answers, blank_answers, score, graded_at, graded_by)
          WHERE p.id = v.id AND p.exam_id = ${examId} AND p.status <> 'CANCELLED'
        `);
          if (updated !== changes.length)
            throw new ConflictException('Los participantes cambiaron durante la operación.');
          const snapshot = (grade: (typeof changes)[number]['next']) => ({
            status: grade.status,
            correctAnswers: grade.correctAnswers,
            incorrectAnswers: grade.incorrectAnswers,
            blankAnswers: grade.blankAnswers,
            score: grade.score?.toString() ?? null,
          });
          await this.audit.log(
            {
              module: 'EXAMS',
              action: 'BULK_UPDATE',
              entity: 'exam_participants',
              entityId: examId,
              previousData: {
                items: changes.map(({ current }) => ({
                  id: current.id,
                  ...snapshot(current),
                  gradedAt: current.gradedAt?.toISOString() ?? null,
                  gradedBy: current.gradedBy,
                })),
              },
              newData: {
                items: changes.map(({ current, next }) => ({ id: current.id, ...snapshot(next) })),
                confirmed: dto.confirmed === true,
              },
              description:
                dto.confirmed === true
                  ? 'Corrección o restablecimiento de calificaciones confirmado.'
                  : 'Registro de calificaciones y ausencias.',
              performedBy: userId,
            },
            tx,
          );
          return { updated, unchanged: ids.length - updated };
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (isExamWriteConflict(error)) {
        throw new ConflictException(
          'La evaluación cambió durante la operación. Vuelve a consultar.',
        );
      }
      throw error;
    }
  }
}
