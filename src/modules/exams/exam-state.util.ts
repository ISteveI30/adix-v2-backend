import { ConflictException } from '@nestjs/common';
import type { ExamStatus } from '../../generated/prisma/client';

type ExamStateContext = {
  participantCount: number;
  activeParticipantCount: number;
  pendingGradeCount: number;
  hasScope: boolean;
  allowsExternal: boolean;
};

export function validateExamTransition(
  current: ExamStatus,
  target: ExamStatus,
  context: ExamStateContext,
) {
  if (current === target) {
    return;
  }

  if (target === 'CANCELLED' && ['PLANNED', 'OPEN'].includes(current)) {
    return;
  }

  if (current === 'PLANNED' && target === 'OPEN') {
    if (!context.hasScope && !context.allowsExternal) {
      throw new ConflictException(
        'Selecciona ciclos participantes o habilita participantes externos.',
      );
    }
    return;
  }

  if (current === 'OPEN' && target === 'COMPLETED') {
    if (context.activeParticipantCount === 0) {
      throw new ConflictException('La evaluación no tiene participantes activos.');
    }
    return;
  }

  if (current === 'COMPLETED' && target === 'CLOSED') {
    if (context.pendingGradeCount !== 0) {
      throw new ConflictException(
        'Existen participantes pendientes de calificar o marcar como ausentes.',
      );
    }
    return;
  }

  if (current === 'CLOSED' && target === 'COMPLETED') {
    return;
  }

  throw new ConflictException('La transición de estado no está permitida.');
}
