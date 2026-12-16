import 'reflect-metadata';
import { Prisma } from '../../generated/prisma/client';
import { GradeOperation } from './dto/exam-grade.dto';
import { prepareExamGrade } from './exam-grade.util';

const scoring = {
  totalQuestions: 100,
  pointsPerCorrect: '4',
  pointsPerIncorrect: '1',
  pointsPerBlank: '0',
};
const pending = {
  status: 'REGISTERED' as const,
  correctAnswers: null,
  incorrectAnswers: null,
  blankAnswers: null,
  score: null,
};
const grade = {
  participantId: 1,
  operation: GradeOperation.GRADE,
  correctAnswers: 75,
  incorrectAnswers: 15,
};
const graded = {
  status: 'ATTENDED' as const,
  correctAnswers: 75,
  incorrectAnswers: 15,
  blankAnswers: 10,
  score: new Prisma.Decimal(285),
};

describe('Exam grade operations', () => {
  it('calculates a grade', () => expect(prepareExamGrade(scoring, pending, grade)).toEqual(graded));
  it('records absence without score', () =>
    expect(
      prepareExamGrade(scoring, pending, { participantId: 1, operation: GradeOperation.ABSENT }),
    ).toEqual({ ...pending, status: 'ABSENT' }));
  it('distinguishes zero from absence', () =>
    expect(
      prepareExamGrade(scoring, pending, {
        ...grade,
        correctAnswers: 0,
        incorrectAnswers: 100,
      })?.score?.toString(),
    ).toBe('0'));
  it('rejects cancelled participants', () =>
    expect(() => prepareExamGrade(scoring, { ...pending, status: 'CANCELLED' }, grade)).toThrow());
  it('rejects incomplete grades', () =>
    expect(() =>
      prepareExamGrade(scoring, pending, { ...grade, incorrectAnswers: undefined }),
    ).toThrow());
  it('rejects excess answers', () =>
    expect(() => prepareExamGrade(scoring, pending, { ...grade, correctAnswers: 100 })).toThrow());
  it('requires correction confirmation', () =>
    expect(() => prepareExamGrade(scoring, graded, { ...grade, correctAnswers: 74 })).toThrow());
  it('allows confirmed correction', () =>
    expect(
      prepareExamGrade(scoring, graded, { ...grade, correctAnswers: 74 }, true)?.score?.toString(),
    ).toBe('281'));
  it('ignores unchanged grades', () => expect(prepareExamGrade(scoring, graded, grade)).toBeNull());
  it('resets a confirmed grade', () =>
    expect(
      prepareExamGrade(
        scoring,
        graded,
        { participantId: 1, operation: GradeOperation.RESET },
        true,
      ),
    ).toEqual(pending));
  it('requires confirmation to replace absence', () =>
    expect(() => prepareExamGrade(scoring, { ...pending, status: 'ABSENT' }, grade)).toThrow());
  it('rejects answers for absence', () =>
    expect(() =>
      prepareExamGrade(scoring, pending, { ...grade, operation: GradeOperation.ABSENT }),
    ).toThrow());
});
