import { validateExamTransition } from './exam-state.util';

const context = {
  participantCount: 0,
  activeParticipantCount: 0,
  pendingGradeCount: 0,
  hasScope: true,
  allowsExternal: false,
};

describe('Exam state transitions', () => {
  it('opens a draft with selected cycles', () => {
    expect(() => validateExamTransition('PLANNED', 'OPEN', context)).not.toThrow();
  });
  it('opens an external-only exam', () => {
    expect(() =>
      validateExamTransition('PLANNED', 'OPEN', {
        ...context,
        hasScope: false,
        allowsExternal: true,
      }),
    ).not.toThrow();
  });
  it('rejects an exam without an eligible audience', () => {
    expect(() =>
      validateExamTransition('PLANNED', 'OPEN', { ...context, hasScope: false }),
    ).toThrow();
  });
  it('rejects grading without participants', () => {
    expect(() => validateExamTransition('OPEN', 'COMPLETED', context)).toThrow();
  });
  it('allows grading with participants', () => {
    expect(() =>
      validateExamTransition('OPEN', 'COMPLETED', {
        ...context,
        participantCount: 2,
        activeParticipantCount: 2,
      }),
    ).not.toThrow();
  });
  it('rejects closing with pending grades', () => {
    expect(() =>
      validateExamTransition('COMPLETED', 'CLOSED', { ...context, pendingGradeCount: 1 }),
    ).toThrow();
  });
  it('closes a graded exam', () => {
    expect(() => validateExamTransition('COMPLETED', 'CLOSED', context)).not.toThrow();
  });
  it('reopens a closed exam for grading', () => {
    expect(() => validateExamTransition('CLOSED', 'COMPLETED', context)).not.toThrow();
  });
  it('cancels an empty open exam', () => {
    expect(() => validateExamTransition('OPEN', 'CANCELLED', context)).not.toThrow();
  });
  it('allows cancellation subject to financial validation', () => {
    expect(() =>
      validateExamTransition('OPEN', 'CANCELLED', { ...context, participantCount: 1 }),
    ).not.toThrow();
  });
  it.each(['COMPLETED', 'CLOSED'] as const)('protects %s exams from cancellation', (status) => {
    expect(() => validateExamTransition(status, 'CANCELLED', context)).toThrow();
  });
  it('rejects skipping states', () => {
    expect(() => validateExamTransition('PLANNED', 'CLOSED', context)).toThrow();
  });
  it('does not restore a cancelled exam', () => {
    expect(() => validateExamTransition('CANCELLED', 'OPEN', context)).toThrow();
  });
  it('accepts an unchanged state', () => {
    expect(() => validateExamTransition('OPEN', 'OPEN', context)).not.toThrow();
  });
});
