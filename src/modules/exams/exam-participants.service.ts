import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { getPagination, paginate } from '../../common/utils/pagination.util';
import { StudentsService } from '../students/students.service';
import {
  AddExternalParticipantDto,
  AddInternalParticipantsDto,
  ChangeParticipantDiscountDto,
  ParticipantSelectionDto,
  QueryExamParticipantsDto,
} from './dto/exam-participant.dto';

const examSelect = {
  id: true,
  title: true,
  examDate: true,
  academicPeriodId: true,
  status: true,
  defaultFee: true,
  externalFee: true,
  allowsExternal: true,
  academicPeriod: { select: { status: true } },
  cycles: {
    select: { cycleId: true, allGroups: true, groups: { select: { cycleGroupId: true } } },
  },
} satisfies Prisma.ExamSelect;
type Exam = Prisma.ExamGetPayload<{ select: typeof examSelect }>;
type FinancialRow = {
  id: number;
  participantId: number;
  status: string;
  concept: string;
  netPaid: Prisma.Decimal;
  adjustedAmount: Prisma.Decimal;
  balance: Prisma.Decimal;
};

const enrollmentSelect = {
  id: true,
  studentId: true,
  cycleId: true,
  cycleGroupId: true,
  areaId: true,
  careerId: true,
} satisfies Prisma.EnrollmentSelect;

const participantSelect = {
  id: true,
  examId: true,
  studentId: true,
  enrollmentId: true,
  participantType: true,
  status: true,
  feeAmount: true,
  discountAmount: true,
  cycleId: true,
  cycleGroupId: true,
  areaId: true,
  careerId: true,
  score: true,
  correctAnswers: true,
  incorrectAnswers: true,
  blankAnswers: true,
  gradedAt: true,
  student: {
    select: {
      id: true,
      code: true,
      firstNames: true,
      lastNames: true,
      dni: true,
      phone: true,
      isExternal: true,
    },
  },
  cycle: { select: { id: true, name: true } },
  cycleGroup: { select: { id: true, name: true } },
  area: { select: { id: true, name: true } },
  career: { select: { id: true, name: true } },
} satisfies Prisma.ExamParticipantSelect;

@Injectable()
export class ExamParticipantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
  ) {}

  async findAll(examId: number, dto: QueryExamParticipantsDto) {
    const { page, limit, skip, take } = getPagination(dto);
    const where: Prisma.ExamParticipantWhereInput = {
      examId,
      status: dto.status,
      participantType: dto.participantType,
      cycleId: dto.cycleId,
      cycleGroupId: dto.cycleGroupId,
      AND: (dto.search ?? '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((term) => ({
          student: {
            OR: [
              { code: { contains: term, mode: 'insensitive' } },
              { firstNames: { contains: term, mode: 'insensitive' } },
              { lastNames: { contains: term, mode: 'insensitive' } },
              { dni: { contains: term } },
            ],
          },
        })),
    };
    return this.prisma.$transaction(
      async (tx) => {
        await this.getExam(tx, examId, false);
        const data = await tx.examParticipant.findMany({
          where,
          skip,
          take,
          select: participantSelect,
          orderBy: [
            { student: { lastNames: 'asc' } },
            { student: { firstNames: 'asc' } },
            { id: 'asc' },
          ],
        });
        const total = await tx.examParticipant.count({ where });
        return paginate(data, total, page, limit);
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  load(examId: number, userId: string) {
    return this.write((tx) => this.loadInTransaction(tx, examId, userId));
  }

  async loadInTransaction(tx: Prisma.TransactionClient, examId: number, userId: string) {
    const exam = await this.getExam(tx, examId);
    if (!exam.cycles.length) return { added: 0, skipped: 0 };
    const enrollments = await tx.enrollment.findMany({
      where: {
        ...this.eligibleEnrollment(exam),
        OR: exam.cycles.map((cycle) => ({
          cycleId: cycle.cycleId,
          ...(cycle.allGroups
            ? {}
            : { cycleGroupId: { in: cycle.groups.map((group) => group.cycleGroupId) } }),
        })),
      },
      select: enrollmentSelect,
    });
    return this.insertInternals(tx, exam, enrollments, userId);
  }

  addInternal(examId: number, dto: AddInternalParticipantsDto, userId: string) {
    return this.write(async (tx) => {
      const exam = await this.getExam(tx, examId);
      const enrollments = await tx.enrollment.findMany({
        where: { ...this.eligibleEnrollment(exam), id: { in: dto.enrollmentIds } },
        select: enrollmentSelect,
      });
      if (enrollments.length !== dto.enrollmentIds.length) {
        throw new ConflictException(
          'Una o más matrículas no están vigentes para la fecha y periodo del examen.',
        );
      }
      return this.insertInternals(tx, exam, enrollments, userId);
    });
  }

  addExternal(examId: number, dto: AddExternalParticipantDto, userId: string) {
    if ((dto.studentId != null) === (dto.student != null)) {
      throw new BadRequestException('Selecciona una persona existente o registra una nueva.');
    }
    return this.write(async (tx) => {
      const exam = await this.getExam(tx, examId);
      if (!exam.allowsExternal) throw new ConflictException('La evaluación no admite externos.');
      const base = this.money(dto.baseFee ?? exam.externalFee.toFixed(2));
      const discountAmount = this.money(dto.discountAmount ?? '0');
      if (discountAmount.gt(base)) throw new BadRequestException('El descuento supera el costo.');
      if (discountAmount.gt(0) && dto.confirmed !== true)
        throw new BadRequestException('Confirma el descuento del participante externo.');
      const feeAmount = base.minus(discountAmount);
      let areaId = dto.areaId ?? null;
      const careerId = dto.careerId ?? null;
      if (careerId !== null) {
        const career = await tx.career.findUnique({
          where: { id: careerId },
          select: { areaId: true, isActive: true },
        });
        if (!career?.isActive) throw new BadRequestException('La carrera no está disponible.');
        if (areaId !== null && areaId !== career.areaId)
          throw new BadRequestException('La carrera no pertenece al área.');
        areaId = career.areaId;
      }
      if (areaId !== null) {
        const area = await tx.area.findUnique({
          where: { id: areaId },
          select: { isActive: true },
        });
        if (!area?.isActive) throw new BadRequestException('El área no está disponible.');
      }
      if (dto.student && (!dto.student.firstNames.trim() || !dto.student.lastNames.trim())) {
        throw new BadRequestException('Ingresa los nombres y apellidos.');
      }
      const student =
        dto.studentId != null
          ? await tx.student.findUnique({
              where: { id: dto.studentId },
              select: { id: true, isActive: true },
            })
          : await this.students.createInTransaction(tx, dto.student!, userId, true);
      if (!student?.isActive) throw new ConflictException('La persona no existe o está inactiva.');
      const enrollment = await tx.enrollment.findFirst({
        where: { ...this.eligibleEnrollment(exam), studentId: student.id },
        select: { id: true },
      });
      if (enrollment)
        throw new ConflictException('La persona tiene matrícula vigente. Agrégala como interna.');
      const existing = await tx.examParticipant.findUnique({
        where: { examId_studentId: { examId, studentId: student.id } },
        select: participantSelect,
      });
      if (existing) {
        if (existing.status === 'CANCELLED')
          throw new ConflictException('El participante fue retirado. Utiliza reincorporar.');
        return existing;
      }
      const saved = await tx.examParticipant.create({
        data: {
          examId,
          studentId: student.id,
          participantType: 'EXTERNAL',
          feeAmount,
          discountAmount,
          areaId,
          careerId,
          registeredBy: userId,
        },
        select: participantSelect,
      });
      await this.createReceivables(tx, exam, [saved]);
      await this.audit.log(
        {
          module: 'EXAMS',
          action: 'CREATE',
          entity: 'exam_participants',
          entityId: saved.id,
          newData: {
            examId,
            studentId: student.id,
            feeAmount: feeAmount.toFixed(2),
            discountAmount: discountAmount.toFixed(2),
          },
          performedBy: userId,
        },
        tx,
      );
      return saved;
    });
  }

  remove(examId: number, dto: ParticipantSelectionDto, userId: string) {
    if (dto.confirmed !== true)
      throw new BadRequestException('Confirma el retiro de participantes.');
    return this.write(async (tx) => {
      const exam = await this.getExam(tx, examId);
      const selected = await this.selected(tx, examId, dto.participantIds);
      return this.cancelParticipants(tx, exam.id, selected, 'Retiro de participantes.', userId);
    });
  }

  async cancelExamInTransaction(
    tx: Prisma.TransactionClient,
    examId: number,
    reason: string,
    userId: string,
  ) {
    const exam = await this.getExam(tx, examId, false);
    if (exam.status !== 'PLANNED' && exam.status !== 'OPEN') {
      throw new ConflictException(
        'Solo se pueden cancelar evaluaciones en borrador o con inscripciones abiertas.',
      );
    }
    const selected = await tx.examParticipant.findMany({
      where: { examId },
      select: participantSelect,
    });
    return this.cancelParticipants(tx, examId, selected, reason, userId);
  }

  private async cancelParticipants(
    tx: Prisma.TransactionClient,
    examId: number,
    selected: {
      id: number;
      status: string;
      score: Prisma.Decimal | null;
      feeAmount: Prisma.Decimal;
    }[],
    reason: string,
    userId: string,
  ) {
    const targets = selected.filter((p) => p.status !== 'CANCELLED');
    if (selected.some((p) => p.score !== null) || targets.some((p) => p.status !== 'REGISTERED')) {
      throw new ConflictException(
        'No se pueden cancelar participaciones con resultados académicos.',
      );
    }
    if (!selected.length) return { removed: 0 };
    const ids = targets.map((p) => p.id);
    const balances = await this.financialRows(
      tx,
      selected.map((p) => p.id),
    );
    if (balances.some((row) => row.netPaid.gt(0))) {
      throw new ConflictException(
        'Hay pagos vigentes. Realiza el extorno correspondiente antes de cancelar.',
      );
    }
    const targetIds = new Set(ids);
    if (balances.some((row) => !targetIds.has(row.participantId) && row.status === 'ACTIVE')) {
      throw new ConflictException('Hay participantes retirados con obligaciones activas.');
    }
    this.validateBalances(balances, targets);
    if (!ids.length) return { removed: 0 };
    const active = balances.filter((row) => row.status === 'ACTIVE');
    const operationCode = randomUUID();
    const adjustments = active
      .filter((row) => row.balance.gt(0))
      .map((row) => ({
        accountReceivableId: row.id,
        operationCode,
        type: 'DECREASE' as const,
        amount: row.balance,
        reason,
        performedBy: userId,
      }));
    if (adjustments.length) await tx.receivableAdjustment.createMany({ data: adjustments });
    if (active.length) {
      const result = await tx.accountReceivable.updateMany({
        where: { id: { in: active.map((row) => row.id) } },
        data: { status: 'CANCELLED' },
      });
      if (result.count !== active.length)
        throw new ConflictException('Las obligaciones cambiaron durante la operación.');
    }
    const result = await tx.examParticipant.updateMany({
      where: { id: { in: ids } },
      data: { status: 'CANCELLED' },
    });
    if (result.count !== ids.length)
      throw new ConflictException('Las participaciones cambiaron durante la operación.');
    await this.audit.log(
      {
        module: 'EXAMS',
        action: 'CANCEL',
        entity: 'exam_participants',
        entityId: examId,
        newData: { participantIds: ids, operationCode, receivableIds: active.map((row) => row.id) },
        description: reason,
        performedBy: userId,
      },
      tx,
    );
    return { removed: ids.length };
  }

  restore(examId: number, dto: ParticipantSelectionDto, userId: string) {
    return this.write(async (tx) => {
      const exam = await this.getExam(tx, examId);
      const selected = await this.selected(tx, examId, dto.participantIds);
      const targets = selected.filter((p) => p.status === 'CANCELLED');
      if (!targets.length) return { restored: 0 };
      const ids = targets.map((p) => p.id);
      const inactive = await tx.student.count({
        where: { id: { in: targets.map((p) => p.studentId) }, isActive: false },
      });
      if (inactive) throw new ConflictException('Hay personas inactivas.');
      const internalIds = targets.flatMap((p) => (p.enrollmentId == null ? [] : [p.enrollmentId]));
      if (
        internalIds.length &&
        (await tx.enrollment.count({
          where: { ...this.eligibleEnrollment(exam), id: { in: internalIds } },
        })) !== internalIds.length
      ) {
        throw new ConflictException('Hay matrículas que ya no están vigentes para la evaluación.');
      }
      const balances = await this.financialRows(tx, ids);
      if (
        balances.some(
          (row) =>
            row.concept !== 'EXAM' ||
            row.status !== 'CANCELLED' ||
            !row.balance.isZero() ||
            !row.netPaid.isZero() ||
            !row.adjustedAmount.isZero(),
        )
      ) {
        throw new ConflictException('Existen obligaciones que requieren revisión financiera.');
      }
      await tx.examParticipant.updateMany({
        where: { id: { in: ids } },
        data: { status: 'REGISTERED' },
      });
      await this.createReceivables(tx, exam, targets);
      await this.audit.log(
        {
          module: 'EXAMS',
          action: 'RESTORE',
          entity: 'exam_participants',
          entityId: exam.id,
          newData: { participantIds: ids },
          description: 'Reincorporación de participantes.',
          performedBy: userId,
        },
        tx,
      );
      return { restored: ids.length };
    });
  }

  discount(examId: number, id: number, dto: ChangeParticipantDiscountDto, userId: string) {
    if (dto.confirmed !== true) throw new BadRequestException('Confirma el cambio de descuento.');
    const discountAmount = this.money(dto.discountAmount);
    return this.write(async (tx) => {
      const exam = await this.getExam(tx, examId);
      const [current] = await this.selected(tx, examId, [id]);
      if (current.status !== 'REGISTERED')
        throw new ConflictException('Solo se puede modificar el costo de participantes inscritos.');
      const base = current.feeAmount.plus(current.discountAmount);
      if (discountAmount.gt(base)) throw new BadRequestException('El descuento supera el costo.');
      if (discountAmount.eq(current.discountAmount)) return current;
      const feeAmount = base.minus(discountAmount);
      const balances = await this.financialRows(tx, [id]);
      this.validateBalances(balances, [current]);
      const active = balances.filter((row) => row.status === 'ACTIVE');
      if (active[0] && feeAmount.lt(active[0].netPaid))
        throw new ConflictException('El nuevo costo no puede ser inferior al importe pagado.');
      if (active[0]) {
        const delta = feeAmount.minus(current.feeAmount);
        await tx.receivableAdjustment.create({
          data: {
            accountReceivableId: active[0].id,
            operationCode: randomUUID(),
            type: delta.gt(0) ? 'INCREASE' : 'DECREASE',
            amount: delta.abs(),
            reason: 'Modificación de descuento de evaluación.',
            performedBy: userId,
          },
        });
      } else {
        await this.createReceivables(tx, exam, [{ id, studentId: current.studentId, feeAmount }]);
      }
      const saved = await tx.examParticipant.update({
        where: { id },
        data: { feeAmount, discountAmount },
        select: participantSelect,
      });
      await this.audit.log(
        {
          module: 'EXAMS',
          action: 'ADJUST',
          entity: 'exam_participants',
          entityId: id,
          previousData: {
            feeAmount: current.feeAmount.toFixed(2),
            discountAmount: current.discountAmount.toFixed(2),
          },
          newData: { feeAmount: feeAmount.toFixed(2), discountAmount: discountAmount.toFixed(2) },
          description: 'Modificación de descuento de evaluación.',
          performedBy: userId,
        },
        tx,
      );
      return saved;
    });
  }

  private async getExam(tx: Prisma.TransactionClient, id: number, editable = true) {
    const exam = await tx.exam.findUnique({ where: { id }, select: examSelect });
    if (!exam) throw new NotFoundException('La evaluación no existe.');
    if (editable && (exam.status !== 'OPEN' || exam.academicPeriod.status !== 'ACTIVE'))
      throw new ConflictException(
        'Las inscripciones no están abiertas o el periodo no está activo.',
      );
    return exam;
  }

  private eligibleEnrollment(exam: Exam): Prisma.EnrollmentWhereInput {
    return {
      status: 'ACTIVE',
      startDate: { lte: exam.examDate },
      endDate: { gte: exam.examDate },
      student: { isActive: true },
      cycle: {
        academicPeriodId: exam.academicPeriodId,
        status: 'ACTIVE',
        cycleType: { isActive: true },
        startDate: { lte: exam.examDate },
        endDate: { gte: exam.examDate },
      },
      AND: [{ OR: [{ cycleGroupId: null }, { cycleGroup: { isActive: true } }] }],
    };
  }

  private async insertInternals(
    tx: Prisma.TransactionClient,
    exam: Exam,
    enrollments: Prisma.EnrollmentGetPayload<{ select: typeof enrollmentSelect }>[],
    userId: string,
  ) {
    if (!enrollments.length) return { added: 0, skipped: 0 };
    const existing = await tx.examParticipant.findMany({
      where: { examId: exam.id, studentId: { in: enrollments.map((row) => row.studentId) } },
      select: { studentId: true },
    });
    const occupied = new Set(existing.map((row) => row.studentId));
    const data = enrollments
      .filter((row) => !occupied.has(row.studentId))
      .map((row) => ({
        examId: exam.id,
        studentId: row.studentId,
        enrollmentId: row.id,
        cycleId: row.cycleId,
        cycleGroupId: row.cycleGroupId,
        areaId: row.areaId,
        careerId: row.careerId,
        participantType: 'INTERNAL' as const,
        feeAmount: exam.defaultFee,
        registeredBy: userId,
      }));
    if (!data.length) return { added: 0, skipped: enrollments.length };
    const created = await tx.examParticipant.createManyAndReturn({
      data,
      select: { id: true, studentId: true, feeAmount: true },
    });
    await this.createReceivables(tx, exam, created);
    await this.audit.log(
      {
        module: 'EXAMS',
        action: 'BULK_UPDATE',
        entity: 'exam_participants',
        entityId: exam.id,
        newData: {
          participantIds: created.map((row) => row.id),
          count: created.length,
          feeAmount: exam.defaultFee.toFixed(2),
        },
        performedBy: userId,
      },
      tx,
    );
    return { added: created.length, skipped: enrollments.length - created.length };
  }

  private async createReceivables(
    tx: Prisma.TransactionClient,
    exam: Exam,
    participants: { id: number; studentId: number; feeAmount: Prisma.Decimal }[],
  ) {
    const data = participants
      .filter((row) => row.feeAmount.gt(0))
      .map((row) => ({
        studentId: row.studentId,
        examParticipantId: row.id,
        concept: 'EXAM' as const,
        description: `Evaluación: ${exam.title}`,
        amount: row.feeAmount,
        dueDate: exam.examDate,
      }));
    if (data.length) await tx.accountReceivable.createMany({ data });
  }

  private async selected(tx: Prisma.TransactionClient, examId: number, ids: number[]) {
    const rows = await tx.examParticipant.findMany({
      where: { examId, id: { in: ids } },
      select: participantSelect,
    });
    if (rows.length !== ids.length)
      throw new NotFoundException('Uno o más participantes no pertenecen a la evaluación.');
    return rows;
  }

  private financialRows(tx: Prisma.TransactionClient, ids: number[]) {
    return tx.$queryRaw<FinancialRow[]>(Prisma.sql`
      WITH scoped AS (
        SELECT id, exam_participant_id, status, concept, amount FROM accounts_receivable
        WHERE exam_participant_id IN (${Prisma.join(ids)})
      ), paid AS (
        SELECT pa.account_receivable_id, SUM(CASE WHEN p.type = 'PAYMENT' THEN pa.amount ELSE -pa.amount END) AS net
        FROM payment_allocations pa JOIN scoped s ON s.id = pa.account_receivable_id
        JOIN payments p ON p.id = pa.payment_id GROUP BY pa.account_receivable_id
      ), adjusted AS (
        SELECT a.account_receivable_id, SUM(CASE WHEN a.type IN ('INCREASE', 'RESTRUCTURE_IN') THEN a.amount ELSE -a.amount END) AS net
        FROM receivable_adjustments a JOIN scoped s ON s.id = a.account_receivable_id GROUP BY a.account_receivable_id
      ) SELECT s.id, s.exam_participant_id AS "participantId", s.status::text AS status, s.concept::text AS concept,
        COALESCE(p.net, 0) AS "netPaid", s.amount + COALESCE(a.net, 0) AS "adjustedAmount",
        s.amount + COALESCE(a.net, 0) - COALESCE(p.net, 0) AS balance
      FROM scoped s LEFT JOIN paid p ON p.account_receivable_id = s.id LEFT JOIN adjusted a ON a.account_receivable_id = s.id
    `);
  }

  private validateBalances(
    rows: FinancialRow[],
    targets: { id: number; feeAmount: Prisma.Decimal }[],
  ) {
    const active = new Map<number, Prisma.Decimal>();
    for (const row of rows) {
      if (row.concept !== 'EXAM')
        throw new ConflictException(
          'Existe una obligación de otro concepto vinculada a la evaluación.',
        );
      if (row.netPaid.lt(0) || row.balance.lt(0) || row.adjustedAmount.lt(0))
        throw new ConflictException('Existen saldos inconsistentes.');
      if (row.status !== 'ACTIVE') {
        if (
          row.status !== 'CANCELLED' ||
          !row.balance.isZero() ||
          !row.netPaid.isZero() ||
          !row.adjustedAmount.isZero()
        )
          throw new ConflictException('Existen obligaciones inactivas inconsistentes.');
        continue;
      }
      if (active.has(row.participantId))
        throw new ConflictException('Existe más de una obligación activa por participante.');
      active.set(row.participantId, row.adjustedAmount);
    }
    if (targets.some((row) => !(active.get(row.id) ?? new Prisma.Decimal(0)).eq(row.feeAmount)))
      throw new ConflictException('Las obligaciones no coinciden con los costos de participación.');
  }

  private money(value: string) {
    if (typeof value !== 'string' || !/^\d{1,10}(\.\d{1,2})?$/.test(value))
      throw new BadRequestException('El importe no es válido.');
    return new Prisma.Decimal(value);
  }

  private async write<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.prisma.$transaction(operation, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2034'].includes(error.code)
      )
        throw new ConflictException(
          'La información cambió durante la operación. Vuelve a consultar.',
        );
      throw error;
    }
  }
}
