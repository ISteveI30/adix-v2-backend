-- AlterTable
ALTER TABLE "exam_cycles" ADD COLUMN     "all_groups" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "exam_participants" ADD COLUMN     "area_id" INTEGER,
ADD COLUMN     "career_id" INTEGER,
ADD COLUMN     "cycle_group_id" INTEGER,
ADD COLUMN     "cycle_id" INTEGER,
ADD COLUMN     "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "exams" ADD COLUMN     "external_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "subject_id" INTEGER;

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "is_external" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "subjects" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_groups" (
    "exam_id" INTEGER NOT NULL,
    "cycle_id" INTEGER NOT NULL,
    "cycle_group_id" INTEGER NOT NULL,

    CONSTRAINT "exam_groups_pkey" PRIMARY KEY ("exam_id","cycle_group_id")
);

-- CreateTable
CREATE TABLE "exam_career_vacancies" (
    "exam_id" INTEGER NOT NULL,
    "career_id" INTEGER NOT NULL,
    "vacancies" INTEGER NOT NULL,

    CONSTRAINT "exam_career_vacancies_pkey" PRIMARY KEY ("exam_id","career_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subjects_name_key" ON "subjects"("name");

-- CreateIndex
CREATE INDEX "exam_groups_exam_id_cycle_id_idx" ON "exam_groups"("exam_id", "cycle_id");

-- CreateIndex
CREATE INDEX "exam_groups_cycle_group_id_cycle_id_idx" ON "exam_groups"("cycle_group_id", "cycle_id");

-- CreateIndex
CREATE INDEX "exam_career_vacancies_career_id_idx" ON "exam_career_vacancies"("career_id");

-- CreateIndex
CREATE INDEX "exam_participants_exam_id_cycle_id_idx" ON "exam_participants"("exam_id", "cycle_id");

-- CreateIndex
CREATE INDEX "exam_participants_exam_id_career_id_score_idx" ON "exam_participants"("exam_id", "career_id", "score" DESC);

-- CreateIndex
CREATE INDEX "exams_subject_id_idx" ON "exams"("subject_id");

-- AddForeignKey
ALTER TABLE "exam_groups" ADD CONSTRAINT "exam_groups_exam_id_cycle_id_fkey" FOREIGN KEY ("exam_id", "cycle_id") REFERENCES "exam_cycles"("exam_id", "cycle_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_groups" ADD CONSTRAINT "exam_groups_cycle_group_id_cycle_id_fkey" FOREIGN KEY ("cycle_group_id", "cycle_id") REFERENCES "cycle_groups"("id", "cycle_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_career_vacancies" ADD CONSTRAINT "exam_career_vacancies_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_career_vacancies" ADD CONSTRAINT "exam_career_vacancies_career_id_fkey" FOREIGN KEY ("career_id") REFERENCES "careers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_participants" ADD CONSTRAINT "exam_participants_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_participants" ADD CONSTRAINT "exam_participants_cycle_group_id_cycle_id_fkey" FOREIGN KEY ("cycle_group_id", "cycle_id") REFERENCES "cycle_groups"("id", "cycle_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_participants" ADD CONSTRAINT "exam_participants_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_participants" ADD CONSTRAINT "exam_participants_career_id_fkey" FOREIGN KEY ("career_id") REFERENCES "careers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Append to the NEW migration generated from the supplied schema, before applying it.
-- Preserve existing fees and assignments if exam data already exists.
UPDATE exams SET external_fee = default_fee;

UPDATE exam_participants AS p
SET cycle_id = e.cycle_id,
    cycle_group_id = e.cycle_group_id,
    area_id = e.area_id,
    career_id = e.career_id
FROM enrollments AS e
WHERE p.enrollment_id = e.id AND p.student_id = e.student_id;

-- Existing people remain visible as students. Only new external registrations
-- set is_external=true; historical classification requires explicit review.
ALTER TABLE exams
    ADD CONSTRAINT chk_exam_external_fee CHECK (external_fee >= 0);

ALTER TABLE exam_participants
    ADD CONSTRAINT chk_exam_discount CHECK (discount_amount >= 0 AND fee_amount + discount_amount <= 9999999999.99),
    ADD CONSTRAINT chk_exam_nonnegative_score CHECK (score IS NULL OR score >= 0),
    ADD CONSTRAINT chk_exam_group_cycle CHECK (cycle_group_id IS NULL OR cycle_id IS NOT NULL);

ALTER TABLE exam_career_vacancies
    ADD CONSTRAINT chk_exam_vacancies_positive CHECK (vacancies > 0);

