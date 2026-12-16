
-- CreateEnum
CREATE TYPE "attendance_recovery_status" AS ENUM (
    'PLANNED',
    'COMPLETED',
    'CANCELLED'
);

-- AlterTable
ALTER TABLE "attendances"
ADD COLUMN "scheduled_early_entry_time" TIME(0),
ADD COLUMN "scheduled_exit_time" TIME(0);

ALTER TABLE "cycle_group_schedules"
ADD COLUMN "early_entry_time" TIME(0);

ALTER TABLE "cycle_groups"
ADD COLUMN "early_entry_time" TIME(0);

ALTER TABLE "shifts"
ADD COLUMN "early_entry_time" TIME(0);

-- CreateTable
CREATE TABLE "attendance_recoveries" (
    "id" SERIAL NOT NULL,
    "attendance_id" INTEGER NOT NULL,
    "cycle_id" INTEGER NOT NULL,
    "cycle_group_id" INTEGER,
    "shift_id" INTEGER NOT NULL,

    "recovery_date" DATE NOT NULL,
    "status" "attendance_recovery_status" NOT NULL DEFAULT 'PLANNED',

    "entry_at" TIMESTAMPTZ(3),

    "scheduled_early_entry_time" TIME(0),
    "scheduled_entry_time" TIME(0),
    "scheduled_exit_time" TIME(0),
    "applied_tolerance_minutes" INTEGER,

    "attendance_status" "attendance_status",

    "observations" TEXT,
    "cancellation_reason" TEXT,

    "registered_by" VARCHAR(100) NOT NULL,
    "confirmed_by" VARCHAR(100),
    "cancelled_by" VARCHAR(100),

    "confirmed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),

    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_recoveries_pkey"
    PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "attendance_recoveries_attendance_id_key"
ON "attendance_recoveries"("attendance_id");

CREATE INDEX "attendance_recoveries_recovery_date_status_idx"
ON "attendance_recoveries"("recovery_date", "status");

CREATE INDEX "attendance_recoveries_cycle_id_recovery_date_idx"
ON "attendance_recoveries"("cycle_id", "recovery_date");

CREATE INDEX "attendance_recoveries_shift_id_recovery_date_idx"
ON "attendance_recoveries"("shift_id", "recovery_date");

-- AddForeignKey
ALTER TABLE "attendance_recoveries"
ADD CONSTRAINT "attendance_recoveries_attendance_id_fkey"
FOREIGN KEY ("attendance_id")
REFERENCES "attendances"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "attendance_recoveries"
ADD CONSTRAINT "attendance_recoveries_cycle_id_fkey"
FOREIGN KEY ("cycle_id")
REFERENCES "cycles"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "attendance_recoveries"
ADD CONSTRAINT "attendance_recoveries_cycle_group_id_cycle_id_fkey"
FOREIGN KEY ("cycle_group_id", "cycle_id")
REFERENCES "cycle_groups"("id", "cycle_id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

ALTER TABLE "attendance_recoveries"
ADD CONSTRAINT "attendance_recoveries_shift_id_fkey"
FOREIGN KEY ("shift_id")
REFERENCES "shifts"("id")
ON DELETE RESTRICT
ON UPDATE CASCADE;

-- Validacion de horarios

ALTER TABLE "shifts"
ADD CONSTRAINT "chk_shift_early_entry"
CHECK (
    "early_entry_time" IS NULL
    OR (
        "start_time" IS NOT NULL
        AND "early_entry_time" <= "start_time"
    )
);

ALTER TABLE "cycle_groups"
ADD CONSTRAINT "chk_group_early_entry"
CHECK (
    "early_entry_time" IS NULL
    OR "entry_time" IS NULL
    OR "early_entry_time" <= "entry_time"
);

ALTER TABLE "cycle_group_schedules"
ADD CONSTRAINT "chk_schedule_early_entry"
CHECK (
    "early_entry_time" IS NULL
    OR "early_entry_time" <= "entry_time"
);

-- Validacion de horarios historicos

ALTER TABLE "attendances"
ADD CONSTRAINT "chk_attendance_scheduled_early_entry"
CHECK (
    "scheduled_early_entry_time" IS NULL
    OR (
        "scheduled_entry_time" IS NOT NULL
        AND "scheduled_early_entry_time" <= "scheduled_entry_time"
    )
);

ALTER TABLE "attendances"
ADD CONSTRAINT "chk_attendance_scheduled_exit"
CHECK (
    "scheduled_exit_time" IS NULL
    OR (
        "scheduled_entry_time" IS NOT NULL
        AND "scheduled_exit_time" > "scheduled_entry_time"
    )
);

-- Validacion del estado de recuperacion

ALTER TABLE "attendance_recoveries"
ADD CONSTRAINT "chk_recovery_attendance_status"
CHECK (
    "attendance_status" IS NULL
    OR "attendance_status" IN ('PRESENT', 'LATE')
);

ALTER TABLE "attendance_recoveries"
ADD CONSTRAINT "chk_recovery_state"
CHECK (
    (
        "status" = 'PLANNED'
        AND "entry_at" IS NULL
        AND "attendance_status" IS NULL
        AND "confirmed_at" IS NULL
        AND "confirmed_by" IS NULL
        AND "cancelled_at" IS NULL
        AND "cancelled_by" IS NULL
        AND "cancellation_reason" IS NULL
    )
    OR
    (
        "status" = 'COMPLETED'
        AND "entry_at" IS NOT NULL
        AND "attendance_status" IS NOT NULL
        AND "confirmed_at" IS NOT NULL
        AND "confirmed_by" IS NOT NULL
        AND "cancelled_at" IS NULL
        AND "cancelled_by" IS NULL
        AND "cancellation_reason" IS NULL
    )
    OR
    (
        "status" = 'CANCELLED'
        AND "entry_at" IS NULL
        AND "attendance_status" IS NULL
        AND "confirmed_at" IS NULL
        AND "confirmed_by" IS NULL
        AND "cancelled_at" IS NOT NULL
        AND "cancelled_by" IS NOT NULL
        AND "cancellation_reason" IS NOT NULL
        AND BTRIM("cancellation_reason") <> ''
    )
);

-- Validacion del horario aplicado a la recuperacion

ALTER TABLE "attendance_recoveries"
ADD CONSTRAINT "chk_recovery_schedule"
CHECK (
    "status" <> 'COMPLETED'
    OR (
        "scheduled_early_entry_time" IS NOT NULL
        AND "scheduled_entry_time" IS NOT NULL
        AND "scheduled_exit_time" IS NOT NULL
        AND "applied_tolerance_minutes" IS NOT NULL
        AND "scheduled_early_entry_time" <= "scheduled_entry_time"
        AND "scheduled_exit_time" > "scheduled_entry_time"
        AND "applied_tolerance_minutes" >= 0
        AND EXTRACT(
            EPOCH FROM (
                "scheduled_exit_time" - "scheduled_entry_time"
            )
        ) >= "applied_tolerance_minutes" * 60
    )
);

-- Configuracion inicial de turnos existentes

UPDATE "shifts"
SET "early_entry_time" = "start_time"
WHERE "start_time" IS NOT NULL
  AND "early_entry_time" IS NULL;
