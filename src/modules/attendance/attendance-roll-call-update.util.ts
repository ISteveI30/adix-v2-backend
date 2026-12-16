import { ConflictException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

type RollCallUpdate = {
  attendanceId: number;
  status: 'PRESENT' | 'LATE' | 'ABSENT';
  observations: string | null;
};

export async function updateRollCallAttendances(
  tx: Prisma.TransactionClient,
  updates: RollCallUpdate[],
  registeredAt: Date,
  userId: string,
) {
  if (updates.length === 0) {
    return 0;
  }

  if (new Set(updates.map((item) => item.attendanceId)).size !== updates.length) {
    throw new ConflictException('La actualización contiene asistencias repetidas.');
  }

  const values = updates.map(
    (item) => Prisma.sql`
      (
        ${item.attendanceId}::integer,
        ${item.status}::attendance_status,
        ${item.observations}::text
      )
    `,
  );

  const updated = await tx.$executeRaw`
    UPDATE attendances AS a
    SET
      status = v.status,

      entry_at = CASE
        WHEN v.status = 'ABSENT'::attendance_status
          THEN NULL
        ELSE ${registeredAt}::timestamptz
      END,

      registration_method = 'BULK'::attendance_registration_method,

      observations = v.observations,
      registered_by = ${userId},
      updated_at = ${registeredAt}::timestamptz

    FROM (
      VALUES ${Prisma.join(values)}
    ) AS v (
      attendance_id,
      status,
      observations
    )

    WHERE a.id = v.attendance_id
      AND a.status = 'ABSENT'
      AND a.registration_method = 'SYSTEM'
      AND a.is_justified = FALSE
      AND a.is_recovery = FALSE

      AND NOT EXISTS (
        SELECT 1
        FROM attendance_recoveries AS r
        WHERE r.attendance_id = a.id
      )
  `;

  if (updated !== updates.length) {
    throw new ConflictException(
      'Una asistencia cambió durante el pase de lista. Actualiza la lista.',
    );
  }

  return updated;
}
