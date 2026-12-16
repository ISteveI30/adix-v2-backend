import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

type ExamScoring = {
  totalQuestions: number;
  pointsPerCorrect: Prisma.Decimal | string | number;
  pointsPerIncorrect: Prisma.Decimal | string | number;
  pointsPerBlank: Prisma.Decimal | string | number;
};

const MAX_POINTS = new Prisma.Decimal('999999.9999');
const MAX_SCORE = new Prisma.Decimal('99999999.9999');

function parsePoints(value: Prisma.Decimal | string | number) {
  let points: Prisma.Decimal;

  try {
    points = new Prisma.Decimal(value);
  } catch {
    throw new BadRequestException('La puntuación configurada no es válida.');
  }

  if (!points.isFinite() || points.lt(0) || points.gt(MAX_POINTS) || points.decimalPlaces() > 4) {
    throw new BadRequestException('La puntuación configurada no es válida.');
  }

  return points;
}

export function validateExamScoring(scoring: ExamScoring) {
  if (
    !Number.isInteger(scoring.totalQuestions) ||
    scoring.totalQuestions < 1 ||
    scoring.totalQuestions > 2147483647
  ) {
    throw new BadRequestException('La cantidad de preguntas no es válida.');
  }

  const correct = parsePoints(scoring.pointsPerCorrect);
  const incorrect = parsePoints(scoring.pointsPerIncorrect);
  const blank = parsePoints(scoring.pointsPerBlank);
  const maximum = Prisma.Decimal.max(correct, blank).mul(scoring.totalQuestions);

  if (maximum.gt(MAX_SCORE)) {
    throw new BadRequestException('El puntaje máximo excede el límite permitido.');
  }

  return { correct, incorrect, blank, maximum };
}

export function calculateExamScore(
  scoring: ExamScoring,
  correctAnswers: number,
  incorrectAnswers: number,
) {
  const points = validateExamScoring(scoring);

  if (!Number.isInteger(correctAnswers) || correctAnswers < 0) {
    throw new BadRequestException('La cantidad de respuestas correctas no es válida.');
  }

  if (!Number.isInteger(incorrectAnswers) || incorrectAnswers < 0) {
    throw new BadRequestException('La cantidad de respuestas incorrectas no es válida.');
  }

  if (correctAnswers + incorrectAnswers > scoring.totalQuestions) {
    throw new BadRequestException('Las respuestas superan la cantidad de preguntas.');
  }

  const blankAnswers = scoring.totalQuestions - correctAnswers - incorrectAnswers;
  const score = Prisma.Decimal.max(
    0,
    points.correct
      .mul(correctAnswers)
      .minus(points.incorrect.mul(incorrectAnswers))
      .plus(points.blank.mul(blankAnswers)),
  );

  return { correctAnswers, incorrectAnswers, blankAnswers, score };
}
