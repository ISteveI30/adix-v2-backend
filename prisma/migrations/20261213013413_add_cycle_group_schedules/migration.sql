-- CreateTable
CREATE TABLE "cycle_group_schedules" (
    "id" SERIAL NOT NULL,
    "cycle_group_id" INTEGER NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "entry_time" TIME(0) NOT NULL,
    "exit_time" TIME(0) NOT NULL,
    "tolerance_minutes" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cycle_group_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cycle_group_schedules_cycle_group_id_day_of_week_key" ON "cycle_group_schedules"("cycle_group_id", "day_of_week");

-- AddForeignKey
ALTER TABLE "cycle_group_schedules" ADD CONSTRAINT "cycle_group_schedules_cycle_group_id_fkey" FOREIGN KEY ("cycle_group_id") REFERENCES "cycle_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cycle_group_schedules"
ADD CONSTRAINT "chk_group_schedule_day"
CHECK ("day_of_week" BETWEEN 1 AND 7);

ALTER TABLE "cycle_group_schedules"
ADD CONSTRAINT "chk_group_schedule_times"
CHECK ("exit_time" > "entry_time");

ALTER TABLE "cycle_group_schedules"
ADD CONSTRAINT "chk_group_schedule_tolerance"
CHECK (
    "tolerance_minutes" IS NULL
    OR "tolerance_minutes" BETWEEN 0 AND 1440
);