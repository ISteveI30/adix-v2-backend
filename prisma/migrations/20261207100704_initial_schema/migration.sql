BEGIN;

-- CreateEnum
CREATE TYPE "guardian_relationship" AS ENUM ('FATHER', 'MOTHER', 'BROTHER', 'SISTER', 'GRANDFATHER', 'GRANDMOTHER', 'UNCLE', 'AUNT', 'LEGAL_GUARDIAN', 'OTHER');

-- CreateEnum
CREATE TYPE "interested_status" AS ENUM ('ACTIVE', 'CONVERTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "academic_period_status" AS ENUM ('PLANNED', 'ACTIVE', 'FINISHED', 'CLOSED');

-- CreateEnum
CREATE TYPE "cycle_status" AS ENUM ('PLANNED', 'ACTIVE', 'FINISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "academic_modality" AS ENUM ('PRESENTIAL', 'VIRTUAL', 'HYBRID');

-- CreateEnum
CREATE TYPE "enrollment_status" AS ENUM ('ACTIVE', 'FINISHED', 'WITHDRAWN', 'TRANSFERRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "enrollment_action" AS ENUM ('CREATED', 'UPDATED', 'TRANSFERRED', 'RENEGOTIATED', 'WITHDRAWN', 'REACTIVATED', 'FINISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "receivable_concept" AS ENUM ('TUITION', 'CARD', 'EXAM', 'OTHER');

-- CreateEnum
CREATE TYPE "receivable_status" AS ENUM ('ACTIVE', 'CANCELLED', 'TRANSFERRED', 'RESTRUCTURED');

-- CreateEnum
CREATE TYPE "payment_type" AS ENUM ('PAYMENT', 'REVERSAL');

-- CreateEnum
CREATE TYPE "receivable_adjustment_type" AS ENUM ('INCREASE', 'DECREASE', 'WAIVER', 'TRANSFER_OUT', 'TRANSFER_IN', 'RESTRUCTURE_OUT', 'RESTRUCTURE_IN');

-- CreateEnum
CREATE TYPE "attendance_status" AS ENUM ('PRESENT', 'LATE', 'ABSENT');

-- CreateEnum
CREATE TYPE "attendance_registration_method" AS ENUM ('BARCODE', 'MANUAL', 'BULK', 'SYSTEM');

-- CreateEnum
CREATE TYPE "academic_calendar_event_type" AS ENUM ('HOLIDAY', 'SUSPENSION', 'RECOVERY', 'SPECIAL_CLASS', 'OTHER');

-- CreateEnum
CREATE TYPE "exam_type" AS ENUM ('DAILY', 'WEEKLY', 'MOCK');

-- CreateEnum
CREATE TYPE "exam_status" AS ENUM ('PLANNED', 'OPEN', 'COMPLETED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "exam_participant_type" AS ENUM ('INTERNAL', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "exam_participant_status" AS ENUM ('REGISTERED', 'ATTENDED', 'ABSENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "setting_category" AS ENUM ('GENERAL', 'ACADEMIC', 'FINANCIAL', 'ATTENDANCE', 'DOCUMENTS');

-- CreateEnum
CREATE TYPE "audit_module" AS ENUM ('AUTH', 'STUDENTS', 'GUARDIANS', 'INTERESTED', 'ACADEMIC_PERIODS', 'CYCLES', 'ENROLLMENTS', 'ACCOUNTS_RECEIVABLE', 'PAYMENTS', 'ATTENDANCE', 'EXAMS', 'SETTINGS');

-- CreateEnum
CREATE TYPE "audit_action" AS ENUM ('CREATE', 'UPDATE', 'ARCHIVE', 'RESTORE', 'CANCEL', 'REVERSE', 'TRANSFER', 'ADJUST', 'BULK_UPDATE', 'CLOSE', 'REOPEN', 'ACCESS_DENIED');

-- CreateTable
CREATE TABLE "students" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "first_names" VARCHAR(100) NOT NULL,
    "last_names" VARCHAR(100) NOT NULL,
    "dni" VARCHAR(8),
    "birth_date" DATE,
    "phone" VARCHAR(20),
    "email" VARCHAR(150),
    "address" VARCHAR(250),
    "school" VARCHAR(150),
    "observations" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guardians" (
    "id" SERIAL NOT NULL,
    "first_names" VARCHAR(100) NOT NULL,
    "last_names" VARCHAR(100) NOT NULL,
    "dni" VARCHAR(8),
    "phone" VARCHAR(20),
    "alternative_phone" VARCHAR(20),
    "email" VARCHAR(150),
    "address" VARCHAR(250),
    "observations" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "guardians_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_guardians" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "guardian_id" INTEGER NOT NULL,
    "relationship" "guardian_relationship" NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_guardians_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interested" (
    "id" SERIAL NOT NULL,
    "first_names" VARCHAR(100) NOT NULL,
    "last_names" VARCHAR(100),
    "dni" VARCHAR(8),
    "phone" VARCHAR(20),
    "email" VARCHAR(150),
    "academic_period_id" INTEGER,
    "cycle_type_id" INTEGER,
    "student_id" INTEGER,
    "observations" TEXT,
    "status" "interested_status" NOT NULL DEFAULT 'ACTIVE',
    "converted_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interested_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_periods" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "year" INTEGER NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "academic_period_status" NOT NULL DEFAULT 'PLANNED',
    "observations" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "academic_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cycle_types" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cycle_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cycles" (
    "id" SERIAL NOT NULL,
    "academic_period_id" INTEGER NOT NULL,
    "cycle_type_id" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "cycle_status" NOT NULL DEFAULT 'PLANNED',
    "observations" TEXT,
    "attendance_days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cycle_groups" (
    "id" SERIAL NOT NULL,
    "cycle_id" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "area_id" INTEGER,
    "shift_id" INTEGER,
    "classroom_id" INTEGER,
    "modality" "academic_modality",
    "entry_time" TIME(0),
    "exit_time" TIME(0),
    "tolerance_minutes" INTEGER,
    "observations" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cycle_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "areas" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "careers" (
    "id" SERIAL NOT NULL,
    "area_id" INTEGER NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "careers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shifts" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "start_time" TIME(0),
    "end_time" TIME(0),
    "tolerance_minutes" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classrooms" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "capacity" INTEGER,
    "observations" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "classrooms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "cycle_id" INTEGER NOT NULL,
    "cycle_group_id" INTEGER,
    "area_id" INTEGER,
    "career_id" INTEGER,
    "shift_id" INTEGER,
    "classroom_id" INTEGER,
    "modality" "academic_modality",
    "target_admission" VARCHAR(30),
    "enrollment_date" DATE NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "closed_date" DATE,
    "tuition_amount" DECIMAL(12,2) NOT NULL,
    "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "card_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" "enrollment_status" NOT NULL DEFAULT 'ACTIVE',
    "observations" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollment_history" (
    "id" SERIAL NOT NULL,
    "enrollment_id" INTEGER NOT NULL,
    "target_enrollment_id" INTEGER,
    "action" "enrollment_action" NOT NULL,
    "previous_data" JSONB,
    "new_data" JSONB,
    "reason" TEXT,
    "performed_by" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enrollment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts_receivable" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "enrollment_id" INTEGER,
    "exam_participant_id" INTEGER,
    "concept" "receivable_concept" NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "installment_number" INTEGER,
    "amount" DECIMAL(12,2) NOT NULL,
    "due_date" DATE NOT NULL,
    "status" "receivable_status" NOT NULL DEFAULT 'ACTIVE',
    "observations" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_receivable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" SERIAL NOT NULL,
    "operation_code" UUID NOT NULL,
    "receipt_number" VARCHAR(50) NOT NULL,
    "student_id" INTEGER NOT NULL,
    "payment_method_id" INTEGER NOT NULL,
    "original_payment_id" INTEGER,
    "type" "payment_type" NOT NULL DEFAULT 'PAYMENT',
    "amount" DECIMAL(12,2) NOT NULL,
    "payment_date" DATE NOT NULL,
    "reference" VARCHAR(150),
    "observations" TEXT,
    "reversal_reason" TEXT,
    "idempotency_key" UUID,
    "performed_by" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" SERIAL NOT NULL,
    "payment_id" INTEGER NOT NULL,
    "account_receivable_id" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" SERIAL NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "requires_reference" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receivable_adjustments" (
    "id" SERIAL NOT NULL,
    "account_receivable_id" INTEGER NOT NULL,
    "operation_code" UUID NOT NULL,
    "type" "receivable_adjustment_type" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "performed_by" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "receivable_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendances" (
    "id" SERIAL NOT NULL,
    "student_id" INTEGER NOT NULL,
    "enrollment_id" INTEGER NOT NULL,
    "actual_shift_id" INTEGER,
    "attendance_date" DATE NOT NULL,
    "entry_at" TIMESTAMPTZ(3),
    "status" "attendance_status" NOT NULL,
    "registration_method" "attendance_registration_method" NOT NULL,
    "scheduled_entry_time" TIME(0),
    "applied_tolerance_minutes" INTEGER,
    "is_recovery" BOOLEAN NOT NULL DEFAULT false,
    "is_justified" BOOLEAN NOT NULL DEFAULT false,
    "justification" TEXT,
    "justified_at" TIMESTAMPTZ(3),
    "justified_by" VARCHAR(100),
    "observations" TEXT,
    "registered_by" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_calendar" (
    "id" SERIAL NOT NULL,
    "academic_period_id" INTEGER NOT NULL,
    "cycle_id" INTEGER,
    "event_date" DATE NOT NULL,
    "event_type" "academic_calendar_event_type" NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "description" TEXT,
    "requires_attendance" BOOLEAN NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "academic_calendar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams" (
    "id" SERIAL NOT NULL,
    "academic_period_id" INTEGER NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "exam_type" "exam_type" NOT NULL,
    "exam_date" DATE NOT NULL,
    "start_time" TIME(0),
    "end_time" TIME(0),
    "modality" "academic_modality",
    "status" "exam_status" NOT NULL DEFAULT 'PLANNED',
    "allows_external" BOOLEAN NOT NULL DEFAULT false,
    "default_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total_questions" INTEGER NOT NULL,
    "points_per_correct" DECIMAL(10,4) NOT NULL DEFAULT 4,
    "points_per_incorrect" DECIMAL(10,4) NOT NULL DEFAULT 1,
    "points_per_blank" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "observations" TEXT,
    "created_by" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_cycles" (
    "id" SERIAL NOT NULL,
    "exam_id" INTEGER NOT NULL,
    "cycle_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_participants" (
    "id" SERIAL NOT NULL,
    "exam_id" INTEGER NOT NULL,
    "student_id" INTEGER NOT NULL,
    "enrollment_id" INTEGER,
    "participant_type" "exam_participant_type" NOT NULL,
    "status" "exam_participant_status" NOT NULL DEFAULT 'REGISTERED',
    "fee_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "correct_answers" INTEGER,
    "incorrect_answers" INTEGER,
    "blank_answers" INTEGER,
    "score" DECIMAL(12,4),
    "graded_at" TIMESTAMPTZ(3),
    "graded_by" VARCHAR(100),
    "observations" TEXT,
    "registered_by" VARCHAR(100) NOT NULL,
    "registered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exam_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "id" SERIAL NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "value" JSONB NOT NULL,
    "category" "setting_category" NOT NULL DEFAULT 'GENERAL',
    "description" VARCHAR(250),
    "updated_by" VARCHAR(100),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" SERIAL NOT NULL,
    "module" "audit_module" NOT NULL,
    "action" "audit_action" NOT NULL,
    "entity" VARCHAR(100) NOT NULL,
    "entity_id" INTEGER,
    "previous_data" JSONB,
    "new_data" JSONB,
    "description" TEXT,
    "performed_by" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "students_code_key" ON "students"("code");

-- CreateIndex
CREATE UNIQUE INDEX "students_dni_key" ON "students"("dni");

-- CreateIndex
CREATE INDEX "students_last_names_first_names_idx" ON "students"("last_names", "first_names");

-- CreateIndex
CREATE UNIQUE INDEX "guardians_dni_key" ON "guardians"("dni");

-- CreateIndex
CREATE INDEX "guardians_last_names_first_names_idx" ON "guardians"("last_names", "first_names");

-- CreateIndex
CREATE INDEX "student_guardians_guardian_id_idx" ON "student_guardians"("guardian_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_guardians_student_id_guardian_id_key" ON "student_guardians"("student_id", "guardian_id");

-- CreateIndex
CREATE INDEX "interested_status_created_at_idx" ON "interested"("status", "created_at");

-- CreateIndex
CREATE INDEX "interested_academic_period_id_idx" ON "interested"("academic_period_id");

-- CreateIndex
CREATE INDEX "interested_cycle_type_id_idx" ON "interested"("cycle_type_id");

-- CreateIndex
CREATE INDEX "interested_student_id_idx" ON "interested"("student_id");

-- CreateIndex
CREATE INDEX "interested_last_names_first_names_idx" ON "interested"("last_names", "first_names");

-- CreateIndex
CREATE UNIQUE INDEX "academic_periods_code_key" ON "academic_periods"("code");

-- CreateIndex
CREATE INDEX "academic_periods_year_status_idx" ON "academic_periods"("year", "status");

-- CreateIndex
CREATE UNIQUE INDEX "cycle_types_name_key" ON "cycle_types"("name");

-- CreateIndex
CREATE INDEX "cycles_academic_period_id_status_idx" ON "cycles"("academic_period_id", "status");

-- CreateIndex
CREATE INDEX "cycles_cycle_type_id_idx" ON "cycles"("cycle_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "cycles_id_academic_period_id_key" ON "cycles"("id", "academic_period_id");

-- CreateIndex
CREATE UNIQUE INDEX "cycles_academic_period_id_name_key" ON "cycles"("academic_period_id", "name");

-- CreateIndex
CREATE INDEX "cycle_groups_cycle_id_is_active_idx" ON "cycle_groups"("cycle_id", "is_active");

-- CreateIndex
CREATE INDEX "cycle_groups_area_id_idx" ON "cycle_groups"("area_id");

-- CreateIndex
CREATE INDEX "cycle_groups_shift_id_idx" ON "cycle_groups"("shift_id");

-- CreateIndex
CREATE INDEX "cycle_groups_classroom_id_idx" ON "cycle_groups"("classroom_id");

-- CreateIndex
CREATE UNIQUE INDEX "cycle_groups_cycle_id_name_key" ON "cycle_groups"("cycle_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "cycle_groups_id_cycle_id_key" ON "cycle_groups"("id", "cycle_id");

-- CreateIndex
CREATE UNIQUE INDEX "areas_code_key" ON "areas"("code");

-- CreateIndex
CREATE UNIQUE INDEX "areas_name_key" ON "areas"("name");

-- CreateIndex
CREATE UNIQUE INDEX "careers_name_key" ON "careers"("name");

-- CreateIndex
CREATE INDEX "careers_area_id_is_active_idx" ON "careers"("area_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_code_key" ON "shifts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_name_key" ON "shifts"("name");

-- CreateIndex
CREATE UNIQUE INDEX "classrooms_code_key" ON "classrooms"("code");

-- CreateIndex
CREATE INDEX "enrollments_student_id_status_idx" ON "enrollments"("student_id", "status");

-- CreateIndex
CREATE INDEX "enrollments_cycle_id_status_idx" ON "enrollments"("cycle_id", "status");

-- CreateIndex
CREATE INDEX "enrollments_cycle_group_id_status_idx" ON "enrollments"("cycle_group_id", "status");

-- CreateIndex
CREATE INDEX "enrollments_area_id_idx" ON "enrollments"("area_id");

-- CreateIndex
CREATE INDEX "enrollments_career_id_idx" ON "enrollments"("career_id");

-- CreateIndex
CREATE INDEX "enrollments_shift_id_idx" ON "enrollments"("shift_id");

-- CreateIndex
CREATE INDEX "enrollments_classroom_id_idx" ON "enrollments"("classroom_id");

-- CreateIndex
CREATE INDEX "enrollments_enrollment_date_idx" ON "enrollments"("enrollment_date");

-- CreateIndex
CREATE INDEX "enrollments_status_end_date_idx" ON "enrollments"("status", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_id_student_id_key" ON "enrollments"("id", "student_id");

-- CreateIndex
CREATE INDEX "enrollment_history_enrollment_id_created_at_idx" ON "enrollment_history"("enrollment_id", "created_at");

-- CreateIndex
CREATE INDEX "enrollment_history_target_enrollment_id_idx" ON "enrollment_history"("target_enrollment_id");

-- CreateIndex
CREATE INDEX "accounts_receivable_student_id_status_due_date_idx" ON "accounts_receivable"("student_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "accounts_receivable_enrollment_id_concept_installment_numbe_idx" ON "accounts_receivable"("enrollment_id", "concept", "installment_number");

-- CreateIndex
CREATE INDEX "accounts_receivable_exam_participant_id_idx" ON "accounts_receivable"("exam_participant_id");

-- CreateIndex
CREATE INDEX "accounts_receivable_status_due_date_idx" ON "accounts_receivable"("status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "payments_original_payment_id_key" ON "payments"("original_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "payments_operation_code_idx" ON "payments"("operation_code");

-- CreateIndex
CREATE INDEX "payments_receipt_number_idx" ON "payments"("receipt_number");

-- CreateIndex
CREATE INDEX "payments_student_id_payment_date_idx" ON "payments"("student_id", "payment_date");

-- CreateIndex
CREATE INDEX "payments_payment_date_type_idx" ON "payments"("payment_date", "type");

-- CreateIndex
CREATE INDEX "payments_payment_method_id_payment_date_idx" ON "payments"("payment_method_id", "payment_date");

-- CreateIndex
CREATE INDEX "payment_allocations_account_receivable_id_idx" ON "payment_allocations"("account_receivable_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_payment_id_account_receivable_id_key" ON "payment_allocations"("payment_id", "account_receivable_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_code_key" ON "payment_methods"("code");

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_name_key" ON "payment_methods"("name");

-- CreateIndex
CREATE INDEX "receivable_adjustments_account_receivable_id_created_at_idx" ON "receivable_adjustments"("account_receivable_id", "created_at");

-- CreateIndex
CREATE INDEX "receivable_adjustments_operation_code_idx" ON "receivable_adjustments"("operation_code");

-- CreateIndex
CREATE INDEX "attendances_enrollment_id_attendance_date_idx" ON "attendances"("enrollment_id", "attendance_date");

-- CreateIndex
CREATE INDEX "attendances_attendance_date_status_idx" ON "attendances"("attendance_date", "status");

-- CreateIndex
CREATE INDEX "attendances_actual_shift_id_attendance_date_idx" ON "attendances"("actual_shift_id", "attendance_date");

-- CreateIndex
CREATE UNIQUE INDEX "attendances_student_id_attendance_date_key" ON "attendances"("student_id", "attendance_date");

-- CreateIndex
CREATE INDEX "academic_calendar_academic_period_id_event_date_idx" ON "academic_calendar"("academic_period_id", "event_date");

-- CreateIndex
CREATE INDEX "academic_calendar_cycle_id_event_date_idx" ON "academic_calendar"("cycle_id", "event_date");

-- CreateIndex
CREATE INDEX "exams_academic_period_id_exam_date_idx" ON "exams"("academic_period_id", "exam_date");

-- CreateIndex
CREATE INDEX "exams_academic_period_id_exam_type_exam_date_idx" ON "exams"("academic_period_id", "exam_type", "exam_date");

-- CreateIndex
CREATE INDEX "exams_status_exam_date_idx" ON "exams"("status", "exam_date");

-- CreateIndex
CREATE INDEX "exam_cycles_cycle_id_idx" ON "exam_cycles"("cycle_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_cycles_exam_id_cycle_id_key" ON "exam_cycles"("exam_id", "cycle_id");

-- CreateIndex
CREATE INDEX "exam_participants_student_id_idx" ON "exam_participants"("student_id");

-- CreateIndex
CREATE INDEX "exam_participants_enrollment_id_idx" ON "exam_participants"("enrollment_id");

-- CreateIndex
CREATE INDEX "exam_participants_exam_id_status_idx" ON "exam_participants"("exam_id", "status");

-- CreateIndex
CREATE INDEX "exam_participants_exam_id_score_idx" ON "exam_participants"("exam_id", "score" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "exam_participants_id_student_id_key" ON "exam_participants"("id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_participants_exam_id_student_id_key" ON "exam_participants"("exam_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "settings_key_key" ON "settings"("key");

-- CreateIndex
CREATE INDEX "settings_category_idx" ON "settings"("category");

-- CreateIndex
CREATE INDEX "audit_logs_module_created_at_idx" ON "audit_logs"("module", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_entity_id_created_at_idx" ON "audit_logs"("entity", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_guardian_id_fkey" FOREIGN KEY ("guardian_id") REFERENCES "guardians"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interested" ADD CONSTRAINT "interested_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interested" ADD CONSTRAINT "interested_academic_period_id_fkey" FOREIGN KEY ("academic_period_id") REFERENCES "academic_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interested" ADD CONSTRAINT "interested_cycle_type_id_fkey" FOREIGN KEY ("cycle_type_id") REFERENCES "cycle_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycles" ADD CONSTRAINT "cycles_academic_period_id_fkey" FOREIGN KEY ("academic_period_id") REFERENCES "academic_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycles" ADD CONSTRAINT "cycles_cycle_type_id_fkey" FOREIGN KEY ("cycle_type_id") REFERENCES "cycle_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycle_groups" ADD CONSTRAINT "cycle_groups_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycle_groups" ADD CONSTRAINT "cycle_groups_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycle_groups" ADD CONSTRAINT "cycle_groups_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cycle_groups" ADD CONSTRAINT "cycle_groups_classroom_id_fkey" FOREIGN KEY ("classroom_id") REFERENCES "classrooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "careers" ADD CONSTRAINT "careers_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_cycle_group_id_cycle_id_fkey" FOREIGN KEY ("cycle_group_id", "cycle_id") REFERENCES "cycle_groups"("id", "cycle_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_career_id_fkey" FOREIGN KEY ("career_id") REFERENCES "careers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_classroom_id_fkey" FOREIGN KEY ("classroom_id") REFERENCES "classrooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_history" ADD CONSTRAINT "enrollment_history_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_history" ADD CONSTRAINT "enrollment_history_target_enrollment_id_fkey" FOREIGN KEY ("target_enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts_receivable" ADD CONSTRAINT "accounts_receivable_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts_receivable" ADD CONSTRAINT "accounts_receivable_enrollment_id_student_id_fkey" FOREIGN KEY ("enrollment_id", "student_id") REFERENCES "enrollments"("id", "student_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts_receivable" ADD CONSTRAINT "accounts_receivable_exam_participant_id_student_id_fkey" FOREIGN KEY ("exam_participant_id", "student_id") REFERENCES "exam_participants"("id", "student_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_original_payment_id_fkey" FOREIGN KEY ("original_payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_account_receivable_id_fkey" FOREIGN KEY ("account_receivable_id") REFERENCES "accounts_receivable"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receivable_adjustments" ADD CONSTRAINT "receivable_adjustments_account_receivable_id_fkey" FOREIGN KEY ("account_receivable_id") REFERENCES "accounts_receivable"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_enrollment_id_student_id_fkey" FOREIGN KEY ("enrollment_id", "student_id") REFERENCES "enrollments"("id", "student_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_actual_shift_id_fkey" FOREIGN KEY ("actual_shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_calendar" ADD CONSTRAINT "academic_calendar_academic_period_id_fkey" FOREIGN KEY ("academic_period_id") REFERENCES "academic_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_calendar" ADD CONSTRAINT "academic_calendar_cycle_id_academic_period_id_fkey" FOREIGN KEY ("cycle_id", "academic_period_id") REFERENCES "cycles"("id", "academic_period_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_academic_period_id_fkey" FOREIGN KEY ("academic_period_id") REFERENCES "academic_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_cycles" ADD CONSTRAINT "exam_cycles_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_cycles" ADD CONSTRAINT "exam_cycles_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_participants" ADD CONSTRAINT "exam_participants_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_participants" ADD CONSTRAINT "exam_participants_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_participants" ADD CONSTRAINT "exam_participants_enrollment_id_student_id_fkey" FOREIGN KEY ("enrollment_id", "student_id") REFERENCES "enrollments"("id", "student_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ADIX V2: additional business integrity constraints
-- A. People
CREATE UNIQUE INDEX uq_student_primary_guardian
ON student_guardians (student_id) WHERE is_primary = true;

-- B. Academic configuration
ALTER TABLE academic_periods ADD CONSTRAINT chk_academic_period_dates
CHECK (end_date >= start_date);
ALTER TABLE cycles ADD CONSTRAINT chk_cycle_dates
CHECK (end_date >= start_date);
ALTER TABLE cycles ADD CONSTRAINT chk_cycle_attendance_days
CHECK (attendance_days IS NOT NULL AND cardinality(attendance_days) > 0
 AND array_position(attendance_days, NULL) IS NULL
 AND attendance_days <@ ARRAY[1,2,3,4,5,6,7]);
ALTER TABLE shifts ADD CONSTRAINT chk_shift_tolerance CHECK (tolerance_minutes >= 0),
 ADD CONSTRAINT chk_shift_hours CHECK (start_time IS NULL OR end_time IS NULL OR end_time > start_time);
ALTER TABLE cycle_groups ADD CONSTRAINT chk_group_tolerance CHECK (tolerance_minutes IS NULL OR tolerance_minutes >= 0),
 ADD CONSTRAINT chk_group_hours CHECK (entry_time IS NULL OR exit_time IS NULL OR exit_time > entry_time);
ALTER TABLE classrooms ADD CONSTRAINT chk_classroom_capacity CHECK (capacity IS NULL OR capacity > 0);

-- C. Enrollments
CREATE UNIQUE INDEX uq_enrollments_active_student
ON enrollments (student_id) WHERE status = 'ACTIVE';
ALTER TABLE enrollments ADD CONSTRAINT chk_enrollment_dates CHECK (end_date >= start_date),
 ADD CONSTRAINT chk_enrollment_amounts CHECK (tuition_amount >= 0 AND discount_amount >= 0 AND discount_amount <= tuition_amount AND card_amount >= 0);
ALTER TABLE enrollment_history ADD CONSTRAINT chk_enrollment_transfer_target
CHECK (target_enrollment_id IS NULL OR target_enrollment_id <> enrollment_id),
 ADD CONSTRAINT chk_enrollment_transfer_required CHECK (action <> 'TRANSFERRED' OR target_enrollment_id IS NOT NULL);

-- D. Financial management
ALTER TABLE accounts_receivable ADD CONSTRAINT chk_receivable_amount CHECK (amount > 0),
 ADD CONSTRAINT chk_receivable_installment CHECK (installment_number IS NULL OR installment_number >= 0),
 ADD CONSTRAINT chk_receivable_origin CHECK (
 (concept IN ('TUITION','CARD') AND enrollment_id IS NOT NULL AND exam_participant_id IS NULL)
 OR (concept = 'EXAM' AND enrollment_id IS NULL AND exam_participant_id IS NOT NULL)
 OR (concept = 'OTHER' AND (enrollment_id IS NULL OR exam_participant_id IS NULL)));
ALTER TABLE payments ADD CONSTRAINT chk_payment_amount CHECK (amount > 0),
 ADD CONSTRAINT chk_payment_reversal CHECK (
 (type = 'PAYMENT' AND original_payment_id IS NULL AND reversal_reason IS NULL)
 OR (type = 'REVERSAL' AND original_payment_id IS NOT NULL AND original_payment_id <> id AND reversal_reason IS NOT NULL AND btrim(reversal_reason) <> ''));
ALTER TABLE payment_allocations ADD CONSTRAINT chk_allocation_amount CHECK (amount > 0);
ALTER TABLE receivable_adjustments ADD CONSTRAINT chk_adjustment_amount CHECK (amount > 0),
 ADD CONSTRAINT chk_adjustment_reason CHECK (btrim(reason) <> '');

-- E. Attendance
ALTER TABLE attendances ADD CONSTRAINT chk_attendance_tolerance CHECK (applied_tolerance_minutes IS NULL OR applied_tolerance_minutes >= 0),
 ADD CONSTRAINT chk_attendance_entry CHECK ((status = 'ABSENT' AND entry_at IS NULL) OR (status IN ('PRESENT','LATE') AND entry_at IS NOT NULL)),
 ADD CONSTRAINT chk_attendance_justification CHECK (
 (is_justified = false AND justification IS NULL AND justified_at IS NULL AND justified_by IS NULL)
 OR (is_justified = true AND status IN ('ABSENT','LATE') AND justification IS NOT NULL AND btrim(justification) <> '' AND justified_at IS NOT NULL AND justified_by IS NOT NULL)),
 ADD CONSTRAINT chk_attendance_recovery CHECK (is_recovery = false OR status IN ('PRESENT','LATE'));
CREATE UNIQUE INDEX uq_calendar_period_date ON academic_calendar (academic_period_id, event_date)
WHERE cycle_id IS NULL AND is_active = true;
CREATE UNIQUE INDEX uq_calendar_cycle_date ON academic_calendar (cycle_id, event_date)
WHERE cycle_id IS NOT NULL AND is_active = true;

-- F. Examinations
ALTER TABLE exams ADD CONSTRAINT chk_exam_questions CHECK (total_questions > 0),
 ADD CONSTRAINT chk_exam_points CHECK (points_per_correct >= 0 AND points_per_incorrect >= 0 AND points_per_blank >= 0),
 ADD CONSTRAINT chk_exam_fee CHECK (default_fee >= 0),
 ADD CONSTRAINT chk_exam_hours CHECK (start_time IS NULL OR end_time IS NULL OR end_time > start_time);
ALTER TABLE exam_participants ADD CONSTRAINT chk_exam_participant_fee CHECK (fee_amount >= 0),
 ADD CONSTRAINT chk_exam_participant_type CHECK ((participant_type = 'INTERNAL' AND enrollment_id IS NOT NULL) OR (participant_type = 'EXTERNAL' AND enrollment_id IS NULL)),
 ADD CONSTRAINT chk_exam_participant_answers CHECK ((correct_answers IS NULL OR correct_answers >= 0) AND (incorrect_answers IS NULL OR incorrect_answers >= 0) AND (blank_answers IS NULL OR blank_answers >= 0)),
 ADD CONSTRAINT chk_exam_participant_result CHECK (
 (score IS NULL AND correct_answers IS NULL AND incorrect_answers IS NULL AND blank_answers IS NULL AND graded_at IS NULL AND graded_by IS NULL)
 OR (status = 'ATTENDED' AND score IS NOT NULL AND correct_answers IS NOT NULL AND incorrect_answers IS NOT NULL AND blank_answers IS NOT NULL AND graded_at IS NOT NULL AND graded_by IS NOT NULL));

COMMIT;
