import { Prisma } from '../../generated/prisma/client';
import { schedulesOverlap } from './attendance-recovery-overlap.util';

type RecoveryWindow = {
  id: number;
  scheduledEntryTime: Date | null;
  scheduledExitTime: Date | null;
};

export async function loadRecoveryWindows(
  tx: Prisma.TransactionClient,
  studentIds: number[],
  date: Date,
) {
  const byStudent = new Map<number, RecoveryWindow[]>();

  if (studentIds.length === 0) {
    return byStudent;
  }

  const recoveries = await tx.attendanceRecovery.findMany({
    where: {
      recoveryDate: date,
      status: { in: ['PLANNED', 'COMPLETED'] },
      attendance: { studentId: { in: studentIds } },
    },
    select: {
      id: true,
      scheduledEntryTime: true,
      scheduledExitTime: true,
      attendance: { select: { studentId: true } },
    },
  });

  for (const recovery of recoveries) {
    const studentId = recovery.attendance.studentId;
    const windows = byStudent.get(studentId) ?? [];
    windows.push(recovery);
    byStudent.set(studentId, windows);
  }

  return byStudent;
}

export function hasRecoveryConflict(
  recoveries: RecoveryWindow[],
  entryTime: Date | null,
  exitTime: Date | null,
  excludedRecoveryId?: number,
): boolean {
  return recoveries.some((recovery) => {
    if (recovery.id === excludedRecoveryId) {
      return false;
    }

    if (!entryTime || !exitTime || !recovery.scheduledEntryTime || !recovery.scheduledExitTime) {
      return true;
    }

    return schedulesOverlap(
      entryTime,
      exitTime,
      recovery.scheduledEntryTime,
      recovery.scheduledExitTime,
    );
  });
}
