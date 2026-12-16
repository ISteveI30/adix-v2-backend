import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import type { ExamParticipantStatus } from '../../generated/prisma/client';
import { GradeOperation, ExamGradeItemDto } from './dto/exam-grade.dto';
import { calculateExamScore } from './exam-score.util';

type Grade = {
  status: ExamParticipantStatus;
  correctAnswers: number | null;
  incorrectAnswers: number | null;
  blankAnswers: number | null;
  score: Prisma.Decimal | null;
};

export function prepareExamGrade(
  scoring: Parameters<typeof calculateExamScore>[0],
  current: Grade,
  item: ExamGradeItemDto,
  confirmed = false,
): Grade | null {
  if (current.status === 'CANCELLED') {
    throw new ConflictException('El participante fue retirado.');
  }
  let next: Grade;
  if (item.operation === GradeOperation.GRADE) {
    if (item.correctAnswers == null || item.incorrectAnswers == null) {
      throw new BadRequestException('Ingresa buenas y malas.');
    }
    next = {
      status: 'ATTENDED',
      ...calculateExamScore(scoring, item.correctAnswers, item.incorrectAnswers),
    };
  } else {
    if (item.operation !== GradeOperation.ABSENT && item.operation !== GradeOperation.RESET) {
      throw new BadRequestException('Operación inválida.');
    }
    if (item.correctAnswers != null || item.incorrectAnswers != null) {
      throw new BadRequestException('La operación no admite respuestas.');
    }
    next = {
      status: item.operation === GradeOperation.ABSENT ? 'ABSENT' : 'REGISTERED',
      correctAnswers: null,
      incorrectAnswers: null,
      blankAnswers: null,
      score: null,
    };
  }
  if (
    current.status === next.status &&
    current.correctAnswers === next.correctAnswers &&
    current.incorrectAnswers === next.incorrectAnswers &&
    current.blankAnswers === next.blankAnswers &&
    (current.score === null
      ? next.score === null
      : next.score !== null && current.score.eq(next.score))
  ) {
    return null;
  }
  if (
    (current.status !== 'REGISTERED' ||
      current.score !== null ||
      item.operation === GradeOperation.RESET) &&
    confirmed !== true
  ) {
    throw new BadRequestException('Confirma la corrección de calificaciones.');
  }
  return next;
}
