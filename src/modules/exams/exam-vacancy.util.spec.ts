import { classifyVacancy } from './exam-vacancy.util';

describe('Exam vacancy simulation', () => {
  it.each([
    [null, 1, 3, 'NOT_CONFIGURED'],
    [1, 1, null, 'NOT_CONFIGURED'],
    [1, 1, 3, 'REACHED'],
    [3, 1, 3, 'REACHED'],
    [4, 1, 3, 'NOT_REACHED'],
    [2, 2, 3, 'REACHED'],
    [3, 2, 3, 'TIED_AT_CUTOFF'],
    [2, 3, 3, 'TIED_AT_CUTOFF'],
    [1, 5, 3, 'TIED_AT_CUTOFF'],
    [4, 2, 3, 'NOT_REACHED'],
  ] as const)('classifies rank %s, tie %s, vacancies %s', (rank, tied, vacancies, expected) => {
    expect(classifyVacancy(rank, tied, vacancies)).toBe(expected);
  });
});
