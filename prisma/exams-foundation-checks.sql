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
