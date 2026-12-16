import { BadRequestException } from '@nestjs/common';
import { calculateExamScore, validateExamScoring } from './exam-score.util';

const scoring = {
  totalQuestions: 100,
  pointsPerCorrect: '4',
  pointsPerIncorrect: '1',
  pointsPerBlank: '0',
};

describe('Exam scoring', () => {
  it.each([
    [80, 15, 5, '305'],
    [60, 30, 10, '210'],
    [20, 60, 20, '20'],
    [5, 80, 15, '0'],
    [0, 100, 0, '0'],
    [0, 0, 100, '0'],
    [100, 0, 0, '400'],
  ])('calculates %i correct and %i incorrect', (correct, incorrect, blank, score) => {
    const result = calculateExamScore(scoring, correct, incorrect);
    expect(result.blankAnswers).toBe(blank);
    expect(result.score.toString()).toBe(score);
  });

  it('uses exact decimal arithmetic and configurable blank points', () => {
    const result = calculateExamScore(
      {
        totalQuestions: 10,
        pointsPerCorrect: '0.3333',
        pointsPerIncorrect: '0.1111',
        pointsPerBlank: '0.0001',
      },
      3,
      2,
    );
    expect(result.score.toString()).toBe('0.7782');
  });

  it.each([
    [-1, 0],
    [0, -1],
    [1.5, 0],
    [0, 1.5],
    [101, 0],
    [60, 41],
    [NaN, 0],
    [0, Infinity],
  ])('rejects invalid answers %s and %s', (correct, incorrect) => {
    expect(() => calculateExamScore(scoring, correct, incorrect)).toThrow(BadRequestException);
  });

  it.each([0, -1, 2.5, Infinity, 2147483648])(
    'rejects invalid question count %s',
    (totalQuestions) => {
      expect(() => validateExamScoring({ ...scoring, totalQuestions })).toThrow(
        BadRequestException,
      );
    },
  );

  it.each(['-1', 'NaN', 'Infinity', 'invalid', '0.00001', '1000000'])(
    'rejects invalid points %s',
    (pointsPerCorrect) => {
      expect(() => validateExamScoring({ ...scoring, pointsPerCorrect })).toThrow(
        BadRequestException,
      );
    },
  );

  it('rejects negative penalties and blank points', () => {
    expect(() => validateExamScoring({ ...scoring, pointsPerIncorrect: '-1' })).toThrow(
      BadRequestException,
    );
    expect(() => validateExamScoring({ ...scoring, pointsPerBlank: '-1' })).toThrow(
      BadRequestException,
    );
  });

  it('rejects a maximum score outside the database precision', () => {
    expect(() =>
      validateExamScoring({ ...scoring, totalQuestions: 1000, pointsPerCorrect: '999999' }),
    ).toThrow(BadRequestException);
  });

  it('calculates the maximum using the greater positive award', () => {
    expect(validateExamScoring({ ...scoring, pointsPerBlank: '5' }).maximum.toString()).toBe('500');
  });
});
