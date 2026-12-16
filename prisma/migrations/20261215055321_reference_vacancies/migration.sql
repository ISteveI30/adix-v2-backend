-- AlterTable
ALTER TABLE "careers" ADD COLUMN     "reference_vacancies" INTEGER;

-- AlterTable
ALTER TABLE "exams" ADD COLUMN     "simulate_admission" BOOLEAN NOT NULL DEFAULT false;

-- Append to the generated migration, after the ADD COLUMN statements.
ALTER TABLE careers ADD CONSTRAINT chk_career_reference_vacancies CHECK (reference_vacancies IS NULL OR reference_vacancies > 0);
UPDATE exams e SET simulate_admission = TRUE
WHERE EXISTS (SELECT 1 FROM exam_career_vacancies v WHERE v.exam_id = e.id)
   OR (e.status = 'PLANNED' AND e.exam_type = 'MOCK');
