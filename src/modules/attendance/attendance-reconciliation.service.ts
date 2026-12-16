import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';

import { formatDateOnly } from '../../common/utils/date.util';

import { getAttendanceDate } from './attendance-time.util';

import { validateReconciliationRange } from './attendance-reconciliation.util';

import { QueryAttendanceReconciliationDto } from './dto/attendance-reconciliation.dto';

type ReconciliationRow = {
  attendanceDate: Date;
  studentId: number;
  studentCode: string;
  firstNames: string;
  lastNames: string;
  enrollmentId: number;
  cycleId: number;
  cycleName: string;
  cycleGroupId: number | null;
  cycleGroupName: string | null;
  shiftId: number | null;
  shiftName: string | null;
  modality: string | null;
  reviewStatus: 'PENDING' | 'HISTORY_REVIEW';
  reviewReason: string;
};

@Injectable()
export class AttendanceReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  async findPending(dto: QueryAttendanceReconciliationDto) {
    const today = getAttendanceDate(new Date());

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const offset = (page - 1) * limit;

    return this.prisma.$transaction(
      async (tx) => {
        const setting = await tx.setting.findUnique({
          where: {
            key: 'attendance_control_start_date',
          },

          select: {
            value: true,
          },
        });

        if (!setting || typeof setting.value !== 'string') {
          throw new ConflictException('Configura la fecha de inicio del control de asistencia.');
        }

        const controlStartDate = setting.value;

        const { from, to, days } = validateReconciliationRange(
          dto.dateFrom,
          dto.dateTo,
          controlStartDate,
          today,
        );

        const period = await tx.academicPeriod.findUnique({
          where: {
            id: dto.academicPeriodId,
          },

          select: {
            id: true,
            code: true,
            name: true,
            startDate: true,
            endDate: true,
          },
        });

        if (!period) {
          throw new NotFoundException('El periodo académico no existe.');
        }

        if (from < period.startDate || to > period.endDate) {
          throw new BadRequestException('El intervalo debe estar dentro del periodo académico.');
        }

        if (dto.cycleId) {
          const cycle = await tx.cycle.findFirst({
            where: {
              id: dto.cycleId,
              academicPeriodId: period.id,
            },

            select: {
              id: true,
            },
          });

          if (!cycle) {
            throw new BadRequestException('El ciclo no pertenece al periodo seleccionado.');
          }
        }

        if (dto.cycleGroupId) {
          const group = await tx.cycleGroup.findFirst({
            where: {
              id: dto.cycleGroupId,

              cycle: {
                academicPeriodId: period.id,

                ...(dto.cycleId ? { id: dto.cycleId } : {}),
              },
            },

            select: {
              id: true,
            },
          });

          if (!group) {
            throw new BadRequestException('El grupo no pertenece al periodo o ciclo seleccionado.');
          }
        }

        const cycleFilter = dto.cycleId ? Prisma.sql`AND c.id = ${dto.cycleId}` : Prisma.empty;

        const groupFilter = dto.cycleGroupId
          ? Prisma.sql`
              AND e.cycle_group_id = ${dto.cycleGroupId}
            `
          : Prisma.empty;

        const terms = dto.search?.trim().split(/\s+/).filter(Boolean) ?? [];

        const searchFilter = terms.length
          ? Prisma.sql`
              AND (
                ${Prisma.join(
                  terms.map((term) => {
                    const value = `%${term}%`;

                    return Prisma.sql`
                      (
                        s.code ILIKE ${value}
                        OR s.first_names ILIKE ${value}
                        OR s.last_names ILIKE ${value}
                        OR s.dni ILIKE ${value}
                      )
                    `;
                  }),
                  ' AND ',
                )}
              )
            `
          : Prisma.empty;

        const baseQuery = Prisma.sql`
          WITH dates AS (
            SELECT
              ${from}::date + day_number
                AS attendance_date

            FROM generate_series(
              0,
              ${days - 1}::integer
            ) AS day_number
          ),

          eligible_enrollments AS (
            SELECT
              e.id AS enrollment_id,
              e.student_id,
              e.cycle_id,
              e.cycle_group_id,

              e.shift_id AS enrollment_shift_id,
              g.shift_id AS group_shift_id,

              COALESCE(
                e.shift_id,
                g.shift_id
              ) AS shift_id,

              COALESCE(
                e.modality,
                g.modality
              )::text AS modality,

              e.start_date,
              e.end_date,
              e.enrollment_date,
              e.closed_date,

              e.status::text AS enrollment_status,

              e.created_at AS enrollment_created_at,
              e.updated_at AS enrollment_updated_at,

              s.code AS student_code,
              s.first_names,
              s.last_names,
              s.is_active AS student_active,
              s.created_at AS student_created_at,
              s.updated_at AS student_updated_at,

              c.name AS cycle_name,
              c.academic_period_id,
              c.attendance_days,

              c.status::text AS cycle_status,

              c.start_date AS cycle_start_date,
              c.end_date AS cycle_end_date,
              c.created_at AS cycle_created_at,
              c.updated_at AS cycle_updated_at,

              p.status::text AS period_status,

              p.created_at AS period_created_at,
              p.updated_at AS period_updated_at,

              g.name AS cycle_group_name,
              g.is_active AS group_active,
              g.created_at AS group_created_at,
              g.updated_at AS group_updated_at,

              g.early_entry_time AS group_early_entry_time,
              g.entry_time AS group_entry_time,
              g.exit_time AS group_exit_time,
              g.tolerance_minutes AS group_tolerance,

              sh.name AS shift_name,
              sh.is_active AS shift_active,
              sh.created_at AS shift_created_at,
              sh.updated_at AS shift_updated_at,

              sh.early_entry_time AS shift_early_entry_time,
              sh.start_time AS shift_entry_time,
              sh.end_time AS shift_exit_time,
              sh.tolerance_minutes AS shift_tolerance

            FROM enrollments e

            INNER JOIN students s
              ON s.id = e.student_id

            INNER JOIN cycles c
              ON c.id = e.cycle_id

            INNER JOIN academic_periods p
              ON p.id = c.academic_period_id

            LEFT JOIN cycle_groups g
              ON g.id = e.cycle_group_id
              AND g.cycle_id = e.cycle_id

            LEFT JOIN shifts sh
              ON sh.id = COALESCE(
                e.shift_id,
                g.shift_id
              )

            WHERE c.academic_period_id = ${period.id}

              AND e.start_date <= ${to}::date
              AND e.end_date >= ${from}::date

              AND e.enrollment_date <= ${to}::date

              ${cycleFilter}
              ${groupFilter}
              ${searchFilter}
          ),

          student_scope AS (
            SELECT DISTINCT student_id
            FROM eligible_enrollments
          ),

          enrollment_counts AS (
            SELECT
              e.student_id,
              d.attendance_date,
              COUNT(*) AS enrollment_count

            FROM enrollments e

            INNER JOIN student_scope s
              ON s.student_id = e.student_id

            INNER JOIN dates d
              ON d.attendance_date BETWEEN
                e.start_date AND e.end_date

              AND d.attendance_date >= e.enrollment_date

              AND (
                e.closed_date IS NULL
                OR d.attendance_date <= e.closed_date
              )

            GROUP BY
              e.student_id,
              d.attendance_date
          ),

          candidates AS (
            SELECT
              d.attendance_date,
              e.*,

              (
                d.attendance_date::timestamp
                AT TIME ZONE 'America/Lima'
              ) AS day_start,

              ec.enrollment_count,

              calendar.requires_attendance
                AS calendar_requires_attendance,

              calendar.last_changed_at
                AS calendar_changed_at,

              GREATEST(
                schedule.created_at,
                schedule.updated_at
              ) AS schedule_changed_at,

              COALESCE(
                schedule.entry_time,
                e.group_entry_time,
                e.shift_entry_time
              ) AS scheduled_entry_time,

              COALESCE(
                schedule.exit_time,
                e.group_exit_time,
                e.shift_exit_time
              ) AS scheduled_exit_time,

              COALESCE(
                schedule.early_entry_time,
                e.group_early_entry_time,
                e.shift_early_entry_time,

                COALESCE(
                  schedule.entry_time,
                  e.group_entry_time,
                  e.shift_entry_time
                )
              ) AS scheduled_early_entry_time,

              COALESCE(
                schedule.tolerance_minutes,
                e.group_tolerance,
                e.shift_tolerance,
                0
              ) AS scheduled_tolerance

            FROM eligible_enrollments e

            INNER JOIN dates d
              ON d.attendance_date BETWEEN
                e.start_date AND e.end_date

              AND d.attendance_date BETWEEN
                e.cycle_start_date AND e.cycle_end_date

              AND d.attendance_date >= e.enrollment_date

              AND (
                e.closed_date IS NULL
                OR d.attendance_date <= e.closed_date
              )

            INNER JOIN enrollment_counts ec
              ON ec.student_id = e.student_id

              AND ec.attendance_date =
                d.attendance_date

            LEFT JOIN attendances a
              ON a.student_id = e.student_id

              AND a.attendance_date =
                d.attendance_date

            LEFT JOIN LATERAL (
              SELECT
                CASE
                  WHEN COUNT(*) FILTER (
                    WHERE ac.is_active
                      AND ac.cycle_id = e.cycle_id
                  ) > 0

                  THEN BOOL_AND(
                    ac.requires_attendance
                  ) FILTER (
                    WHERE ac.is_active
                      AND ac.cycle_id = e.cycle_id
                  )

                  ELSE BOOL_AND(
                    ac.requires_attendance
                  ) FILTER (
                    WHERE ac.is_active
                      AND ac.cycle_id IS NULL
                  )

                END AS requires_attendance,

                MAX(
                  GREATEST(
                    ac.created_at,
                    ac.updated_at
                  )
                ) AS last_changed_at

              FROM academic_calendar ac

              WHERE ac.academic_period_id =
                e.academic_period_id

                AND ac.event_date =
                  d.attendance_date

                AND (
                  ac.cycle_id IS NULL
                  OR ac.cycle_id = e.cycle_id
                )
            ) calendar ON TRUE

            LEFT JOIN cycle_group_schedules schedule

              ON schedule.cycle_group_id =
                e.cycle_group_id

              AND schedule.day_of_week =
                EXTRACT(
                  ISODOW FROM d.attendance_date
                )::integer

            WHERE a.id IS NULL
          ),

          recovery_scope AS (
            SELECT
              a.student_id,
              r.recovery_date,
              r.scheduled_entry_time,
              r.scheduled_exit_time

            FROM attendance_recoveries r

            INNER JOIN attendances a
              ON a.id = r.attendance_id

            INNER JOIN student_scope s
              ON s.student_id = a.student_id

            WHERE r.recovery_date BETWEEN
              ${from}::date AND ${to}::date

              AND r.status::text IN (
                'PLANNED',
                'COMPLETED'
              )
          ),

          classified AS (
            SELECT
              c.*,

              CASE
                WHEN c.enrollment_created_at >= c.day_start
                  THEN 'Matrícula registrada desde la fecha evaluada.'

                WHEN c.enrollment_updated_at >= c.day_start
                  THEN 'La matrícula tuvo cambios posteriores.'

                WHEN GREATEST(
                  c.cycle_created_at,
                  c.cycle_updated_at
                ) >= c.day_start
                  THEN 'El ciclo tuvo cambios posteriores.'

                WHEN GREATEST(
                  c.period_created_at,
                  c.period_updated_at
                ) >= c.day_start
                  THEN 'El periodo tuvo cambios posteriores.'

                WHEN GREATEST(
                  c.group_created_at,
                  c.group_updated_at
                ) >= c.day_start
                  THEN 'El grupo tuvo cambios posteriores.'

                WHEN GREATEST(
                  c.shift_created_at,
                  c.shift_updated_at
                ) >= c.day_start
                  THEN 'El turno tuvo cambios posteriores.'

                WHEN c.schedule_changed_at >= c.day_start
                  THEN 'El horario tuvo cambios posteriores.'

                WHEN c.calendar_changed_at >= c.day_start
                  THEN 'El calendario tuvo cambios posteriores.'

                WHEN GREATEST(
                  c.student_created_at,
                  c.student_updated_at
                ) >= c.day_start
                  THEN 'El estudiante tuvo cambios posteriores.'

                WHEN c.enrollment_count <> 1
                  THEN 'La asignación histórica de matrícula no es única.'

                WHEN c.enrollment_status <> 'ACTIVE'
                  THEN 'La matrícula ya no está activa.'

                WHEN c.cycle_status <> 'ACTIVE'
                  THEN 'El ciclo ya no está activo.'

                WHEN c.period_status <> 'ACTIVE'
                  THEN 'El periodo ya no está activo.'

                WHEN NOT c.student_active
                  THEN 'El estudiante está inactivo.'

                WHEN c.group_active = FALSE
                  THEN 'El grupo está inactivo.'

                WHEN c.shift_active = FALSE
                  THEN 'El turno está inactivo.'

                WHEN c.enrollment_shift_id IS NOT NULL
                  AND c.group_shift_id IS NOT NULL
                  AND c.enrollment_shift_id <> c.group_shift_id

                  THEN 'Existe una inconsistencia en la asignación del turno.'

                WHEN c.modality IS NULL
                  THEN 'La modalidad no está configurada.'

                WHEN c.modality <> 'VIRTUAL'
                  AND c.shift_id IS NULL

                  THEN 'No existe un turno verificable.'

                WHEN c.modality <> 'VIRTUAL'
                  AND (
                    c.scheduled_entry_time IS NULL
                    OR c.scheduled_exit_time IS NULL
                    OR c.scheduled_early_entry_time IS NULL
                  )

                  THEN 'El horario está incompleto.'

                WHEN c.modality <> 'VIRTUAL'
                  AND (
                    c.scheduled_early_entry_time >
                      c.scheduled_entry_time

                    OR c.scheduled_exit_time <=
                      c.scheduled_entry_time

                    OR c.scheduled_tolerance < 0

                    OR c.scheduled_tolerance * 60 >
                      EXTRACT(
                        EPOCH FROM (
                          c.scheduled_exit_time -
                          c.scheduled_entry_time
                        )
                      )
                  )

                  THEN 'El horario o la tolerancia no son válidos.'

                WHEN EXISTS (
                  SELECT 1

                  FROM recovery_scope r

                  WHERE r.student_id = c.student_id

                    AND r.recovery_date =
                      c.attendance_date

                    AND (
                      c.modality = 'VIRTUAL'

                      OR r.scheduled_entry_time IS NULL

                      OR r.scheduled_exit_time IS NULL
                    )
                )

                  THEN 'Existe una recuperación cuyo horario requiere revisión.'

                WHEN EXISTS (
                  SELECT 1

                  FROM recovery_scope r

                  WHERE r.student_id = c.student_id

                    AND r.recovery_date =
                      c.attendance_date

                    AND c.scheduled_entry_time <
                      r.scheduled_exit_time

                    AND r.scheduled_entry_time <
                      c.scheduled_exit_time
                )

                  THEN 'El horario se superpone con una recuperación.'

                ELSE NULL
              END AS history_reason

            FROM candidates c
          ),

          pending AS (
            SELECT
              c.*,

              CASE
                WHEN c.history_reason IS NOT NULL
                  THEN 'HISTORY_REVIEW'

                ELSE 'PENDING'
              END AS review_status

            FROM classified c

            WHERE c.history_reason IS NOT NULL

              OR COALESCE(
                c.calendar_requires_attendance,

                EXTRACT(
                  ISODOW FROM c.attendance_date
                )::integer = ANY(c.attendance_days)
              )
          )
        `;

        const rows = await tx.$queryRaw<ReconciliationRow[]>(
          Prisma.sql`
            ${baseQuery}

            SELECT
              attendance_date AS "attendanceDate",
              student_id AS "studentId",
              student_code AS "studentCode",
              first_names AS "firstNames",
              last_names AS "lastNames",
              enrollment_id AS "enrollmentId",
              cycle_id AS "cycleId",
              cycle_name AS "cycleName",
              cycle_group_id AS "cycleGroupId",
              cycle_group_name AS "cycleGroupName",
              shift_id AS "shiftId",
              shift_name AS "shiftName",

              modality,

              review_status AS "reviewStatus",

              COALESCE(
                history_reason,
                'No existe asistencia registrada.'
              ) AS "reviewReason"

            FROM pending

            ORDER BY
              attendance_date DESC,
              last_names ASC,
              first_names ASC,
              enrollment_id ASC

            LIMIT ${limit}
            OFFSET ${offset}
          `,
        );

        const [summary] = await tx.$queryRaw<
          {
            total: bigint;
            pending: bigint;
            historyReview: bigint;
          }[]
        >(
          Prisma.sql`
            ${baseQuery}

            SELECT
              COUNT(*) AS total,

              COUNT(*) FILTER (
                WHERE review_status = 'PENDING'
              ) AS pending,

              COUNT(*) FILTER (
                WHERE review_status = 'HISTORY_REVIEW'
              ) AS "historyReview"

            FROM pending
          `,
        );

        const total = Number(summary.total);
        const totalPages = Math.ceil(total / limit);

        return {
          academicPeriod: {
            id: period.id,
            code: period.code,
            name: period.name,
          },

          controlStartDate,

          dateFrom: formatDateOnly(from),
          dateTo: formatDateOnly(to),

          summary: {
            total,

            pending: Number(summary.pending),

            historyReview: Number(summary.historyReview),
          },

          data: rows.map((row) => ({
            ...row,

            attendanceDate: formatDateOnly(row.attendanceDate),
          })),

          meta: {
            page,
            limit,
            total,
            totalPages,
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1,
          },
        };
      },

      {
        isolationLevel: 'RepeatableRead',
        maxWait: 5000,
        timeout: 15000,
      },
    );
  }
}
