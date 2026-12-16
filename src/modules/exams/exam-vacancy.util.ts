export function classifyVacancy(rank: number | null, tiedCount: number, vacancies: number | null) {
  if (rank === null || vacancies === null) {
    return 'NOT_CONFIGURED';
  }
  if (rank > vacancies) {
    return 'NOT_REACHED';
  }
  if (rank + tiedCount - 1 > vacancies) {
    return 'TIED_AT_CUTOFF';
  }
  return 'REACHED';
}
