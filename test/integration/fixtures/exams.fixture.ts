import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../src/database/prisma.service';

export async function createExamFixture(prisma: PrismaService) {
  const tag = `EX${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const userId = `integration-${tag}`;
  const startDate = new Date('2026-01-01T00:00:00Z');
  const endDate = new Date('2026-12-31T00:00:00Z');
  const examDate = new Date('2026-12-14T00:00:00Z');
  return prisma.$transaction(async (tx) => {
    const period = await tx.academicPeriod.create({
      data: { code: tag, name: tag, year: 2026, startDate, endDate, status: 'ACTIVE' },
    });
    const cycleType = await tx.cycleType.create({ data: { name: tag } });
    const cycle = await tx.cycle.create({
      data: {
        academicPeriodId: period.id,
        cycleTypeId: cycleType.id,
        name: tag,
        startDate,
        endDate,
        status: 'ACTIVE',
      },
    });
    const area = await tx.area.create({ data: { code: tag, name: tag } });
    const career = await tx.career.create({ data: { areaId: area.id, name: tag } });
    const group = await tx.cycleGroup.create({
      data: { cycleId: cycle.id, name: 'Grupo A', areaId: area.id },
    });
    const otherGroup = await tx.cycleGroup.create({
      data: { cycleId: cycle.id, name: 'Grupo B', areaId: area.id },
    });
    const students = [];
    const enrollments = [];
    for (let index = 0; index < 4; index++) {
      const student = await tx.student.create({
        data: {
          code: `${tag}${index}`,
          firstNames: `Alumno ${index}`,
          lastNames: tag,
          isExternal: index === 3,
        },
      });
      students.push(student);
      if (index === 3) continue;
      enrollments.push(
        await tx.enrollment.create({
          data: {
            studentId: student.id,
            cycleId: cycle.id,
            cycleGroupId: index === 2 ? otherGroup.id : group.id,
            areaId: area.id,
            careerId: career.id,
            enrollmentDate: startDate,
            startDate,
            endDate,
            tuitionAmount: 0,
            cardAmount: 0,
          },
        }),
      );
    }
    const prefix = await tx.setting.findUnique({ where: { key: 'student_code_prefix' } });
    const temporaryPrefix = prefix
      ? null
      : await tx.setting.create({ data: { key: 'student_code_prefix', value: 'ADX' } });
    const paymentMethod = await tx.paymentMethod.create({ data: { code: tag, name: tag } });
    return {
      tag,
      userId,
      period,
      cycleType,
      cycle,
      area,
      career,
      group,
      otherGroup,
      students,
      enrollments,
      paymentMethod,
      examDate,
      temporaryPrefix,
    };
  });
}

export type ExamFixture = Awaited<ReturnType<typeof createExamFixture>>;

export async function deleteExamFixture(prisma: PrismaService, f: ExamFixture) {
  await prisma.$transaction(async (tx) => {
    const examWhere = { academicPeriodId: f.period.id };
    const participantWhere = { exam: examWhere };
    const receivableWhere = { examParticipant: participantWhere };
    await tx.paymentAllocation.deleteMany({ where: { accountReceivable: receivableWhere } });
    await tx.payment.deleteMany({ where: { performedBy: f.userId, type: 'REVERSAL' } });
    await tx.payment.deleteMany({ where: { performedBy: f.userId } });
    await tx.receivableAdjustment.deleteMany({ where: { accountReceivable: receivableWhere } });
    await tx.accountReceivable.deleteMany({ where: receivableWhere });
    await tx.examParticipant.deleteMany({ where: participantWhere });
    await tx.examCareerVacancy.deleteMany({ where: { exam: examWhere } });
    await tx.examGroup.deleteMany({ where: { examCycle: { exam: examWhere } } });
    await tx.examCycle.deleteMany({ where: { exam: examWhere } });
    await tx.exam.deleteMany({ where: examWhere });
    await tx.enrollmentHistory.deleteMany({ where: { enrollment: { cycleId: f.cycle.id } } });
    await tx.accountReceivable.deleteMany({ where: { enrollment: { cycleId: f.cycle.id } } });
    await tx.enrollment.deleteMany({ where: { cycleId: f.cycle.id } });
    await tx.student.deleteMany({ where: { lastNames: f.tag } });
    await tx.cycleGroup.deleteMany({ where: { cycleId: f.cycle.id } });
    await tx.cycle.delete({ where: { id: f.cycle.id } });
    await tx.cycleType.delete({ where: { id: f.cycleType.id } });
    await tx.career.delete({ where: { id: f.career.id } });
    await tx.area.delete({ where: { id: f.area.id } });
    await tx.academicPeriod.delete({ where: { id: f.period.id } });
    await tx.paymentMethod.delete({ where: { id: f.paymentMethod.id } });
    if (f.temporaryPrefix) await tx.setting.delete({ where: { id: f.temporaryPrefix.id } });
    await tx.auditLog.deleteMany({ where: { performedBy: f.userId } });
  });
}
