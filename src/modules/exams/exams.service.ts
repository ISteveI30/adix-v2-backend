import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { parseDateOnly, formatDateOnly } from '../../common/utils/date.util';
import { ChangeExamStatusDto, QueryExamsDto, SaveExamDto } from './dto/exam.dto';
import { validateExamScoring } from './exam-score.util';
import { validateExamTransition } from './exam-state.util';
import { ExamParticipantsService } from './exam-participants.service';

const examListSelect = {
  id: true,
  academicPeriodId: true,
  title: true,
  examType: true,
  examDate: true,
  status: true,
  totalQuestions: true,
  allowsExternal: true,
  simulateAdmission: true,
  academicPeriod: { select: { id: true, code: true } },
  subject: { select: { id: true, name: true, isActive: true } },
  _count: { select: { participants: { where: { status: { not: 'CANCELLED' } } } } },
} satisfies Prisma.ExamSelect;

const examSelect = {
  ...examListSelect,
  subjectId: true,
  defaultFee: true,
  externalFee: true,
  pointsPerCorrect: true,
  pointsPerIncorrect: true,
  pointsPerBlank: true,
  observations: true,
  createdBy: true,
  createdAt: true,
  updatedAt: true,
  cycles: {
    orderBy: { cycleId: 'asc' },
    select: {
      cycleId: true,
      allGroups: true,
      cycle: { select: { id: true, name: true } },
      groups: {
        orderBy: { cycleGroupId: 'asc' },
        select: { cycleGroupId: true, cycleGroup: { select: { id: true, name: true } } },
      },
    },
  },
} satisfies Prisma.ExamSelect;

type ExamRecord = Prisma.ExamGetPayload<{ select: typeof examSelect }>;

@Injectable()
export class ExamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly participants: ExamParticipantsService,
  ) {}

  async findAll(dto: QueryExamsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const where: Prisma.ExamWhereInput = {
      academicPeriodId: dto.academicPeriodId,
      examType: dto.examType,
      status: dto.status,
      ...(dto.search?.trim()
        ? { title: { contains: dto.search.trim(), mode: 'insensitive' } }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.exam.findMany({
          where,
          select: examListSelect,
          orderBy: [{ examDate: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        this.prisma.exam.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const totalPages = Math.ceil(total / limit);
    return {
      data: rows.map((row) => ({ ...row, examDate: formatDateOnly(row.examDate) })),
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  async findOne(id: number) {
    const exam = await this.prisma.exam.findUnique({ where: { id }, select: examSelect });
    if (!exam) {
      throw new NotFoundException('La evaluación no existe.');
    }
    return this.serialize(exam);
  }

  async save(id: number | null, dto: SaveExamDto, userId: string) {
    const title = dto.title.trim();
    if (!title || title.length > 150) {
      throw new BadRequestException('El nombre de la evaluación no es válido.');
    }
    const examDate = parseDateOnly(dto.examDate);
    const scoring = validateExamScoring(dto);
    const defaultFee = this.parseFee(dto.defaultFee);
    const externalFee = this.parseFee(dto.externalFee);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current =
            id === null ? null : await tx.exam.findUnique({ where: { id }, select: examSelect });
          if (id !== null && !current) {
            throw new NotFoundException('La evaluación no existe.');
          }
          if (current && current.status !== 'PLANNED') {
            throw new ConflictException(
              'Solo se puede editar la configuración de una evaluación en borrador.',
            );
          }
          if (current && (await tx.examParticipant.count({ where: { examId: current.id } }))) {
            throw new ConflictException('La evaluación ya tiene participantes.');
          }
          await this.validateScope(tx, dto, examDate);
          const data = {
            academicPeriodId: dto.academicPeriodId,
            title,
            examType: dto.examType,
            examDate,
            subjectId: dto.subjectId ?? null,
            totalQuestions: dto.totalQuestions,
            pointsPerCorrect: scoring.correct,
            pointsPerIncorrect: scoring.incorrect,
            pointsPerBlank: scoring.blank,
            defaultFee,
            externalFee,
            allowsExternal: dto.allowsExternal,
            simulateAdmission:
              dto.simulateAdmission ?? current?.simulateAdmission ?? dto.examType === 'MOCK',
            observations: dto.observations?.trim() || null,
          };
          const saved = current
            ? await tx.exam.update({ where: { id: current.id }, data, select: { id: true } })
            : await tx.exam.create({ data: { ...data, createdBy: userId }, select: { id: true } });
          if (!data.simulateAdmission) {
            await tx.examCareerVacancy.deleteMany({ where: { examId: saved.id } });
          }
          if (current) {
            await tx.examGroup.deleteMany({ where: { examId: saved.id } });
            await tx.examCycle.deleteMany({ where: { examId: saved.id } });
          }
          if (dto.cycles.length) {
            await tx.examCycle.createMany({
              data: dto.cycles.map((cycle) => ({
                examId: saved.id,
                cycleId: cycle.cycleId,
                allGroups: cycle.allGroups,
              })),
            });
            const groups = dto.cycles.flatMap((cycle) =>
              cycle.groupIds.map((cycleGroupId) => ({
                examId: saved.id,
                cycleId: cycle.cycleId,
                cycleGroupId,
              })),
            );
            if (groups.length) {
              await tx.examGroup.createMany({ data: groups });
            }
          }
          const result = await tx.exam.findUniqueOrThrow({
            where: { id: saved.id },
            select: examSelect,
          });
          await this.audit.log(
            {
              module: 'EXAMS',
              action: current ? 'UPDATE' : 'CREATE',
              entity: 'Exam',
              entityId: saved.id,
              previousData: current ? this.snapshot(current) : undefined,
              newData: this.snapshot(result),
              description: current ? 'Evaluación actualizada.' : 'Evaluación creada.',
              performedBy: userId,
            },
            tx,
          );
          return this.serialize(result);
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2034'].includes(error.code)
      ) {
        throw new ConflictException(
          'La evaluación cambió durante la operación. Vuelve a consultar.',
        );
      }
      throw error;
    }
  }

  async changeStatus(id: number, dto: ChangeExamStatusDto, userId: string) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.exam.findUnique({ where: { id }, select: examSelect });
          if (!current) {
            throw new NotFoundException('La evaluación no existe.');
          }
          if (current.status === dto.status) {
            return this.serialize(current);
          }
          if (
            (dto.status === 'CANCELLED' || current.status === 'CLOSED') &&
            dto.confirmed !== true
          ) {
            throw new BadRequestException('Confirma la operación antes de continuar.');
          }
          const reason =
            dto.status === 'CANCELLED'
              ? 'Cancelación de evaluación.'
              : current.status === 'CLOSED'
                ? 'Reapertura de evaluación.'
                : dto.status === 'OPEN'
                  ? 'Apertura de inscripciones.'
                  : dto.status === 'CLOSED'
                    ? 'Finalización de evaluación.'
                    : 'Inicio de calificación.';
          const counts = await tx.examParticipant.groupBy({
            by: ['status'],
            where: { examId: id },
            _count: { _all: true },
          });
          const participantCount = counts.reduce((sum, row) => sum + row._count._all, 0);
          const activeParticipantCount = counts
            .filter((row) => row.status !== 'CANCELLED')
            .reduce((sum, row) => sum + row._count._all, 0);
          const pendingGradeCount =
            dto.status === 'CLOSED'
              ? await tx.examParticipant.count({
                  where: {
                    examId: id,
                    OR: [
                      { status: 'REGISTERED' },
                      {
                        status: 'ATTENDED',
                        OR: [
                          { score: null },
                          { correctAnswers: null },
                          { incorrectAnswers: null },
                          { blankAnswers: null },
                          { gradedAt: null },
                          { gradedBy: null },
                        ],
                      },
                    ],
                  },
                })
              : 0;
          validateExamTransition(current.status, dto.status, {
            participantCount,
            activeParticipantCount,
            pendingGradeCount,
            hasScope: current.cycles.length > 0,
            allowsExternal: current.allowsExternal,
          });
          if (dto.status === 'OPEN') {
            await this.validateScope(
              tx,
              {
                academicPeriodId: current.academicPeriodId,
                subjectId: current.subjectId,
                cycles: current.cycles.map((cycle) => ({
                  cycleId: cycle.cycleId,
                  allGroups: cycle.allGroups,
                  groupIds: cycle.groups.map((group) => group.cycleGroupId),
                })),
              },
              current.examDate,
            );
            const period = await tx.academicPeriod.findUniqueOrThrow({
              where: { id: current.academicPeriodId },
              select: { status: true },
            });
            if (period.status !== 'ACTIVE') {
              throw new ConflictException('El periodo debe estar activo para abrir inscripciones.');
            }
          }
          if (dto.status === 'CANCELLED') {
            await this.participants.cancelExamInTransaction(tx, id, reason, userId);
          }
          const saved = await tx.exam.update({
            where: { id },
            data: { status: dto.status },
            select: examSelect,
          });
          if (dto.status === 'OPEN') {
            if (
              current.simulateAdmission &&
              !(await tx.examCareerVacancy.count({ where: { examId: id } }))
            ) {
              const references = await tx.career.findMany({
                where: { isActive: true, referenceVacancies: { gt: 0 } },
                select: { id: true, referenceVacancies: true },
              });
              const vacancies = references.flatMap((row) =>
                row.referenceVacancies === null
                  ? []
                  : [{ examId: id, careerId: row.id, vacancies: row.referenceVacancies }],
              );
              if (vacancies.length) await tx.examCareerVacancy.createMany({ data: vacancies });
              await this.audit.log(
                {
                  module: 'EXAMS',
                  action: 'UPDATE',
                  entity: 'ExamCareerVacancy',
                  entityId: id,
                  newData: { vacancies },
                  description: 'Vacantes referenciales copiadas al abrir inscripciones.',
                  performedBy: userId,
                },
                tx,
              );
            }
            await this.participants.loadInTransaction(tx, id, userId);
          }
          await this.audit.log(
            {
              module: 'EXAMS',
              action:
                dto.status === 'CANCELLED'
                  ? 'CANCEL'
                  : dto.status === 'CLOSED'
                    ? 'CLOSE'
                    : current.status === 'CLOSED'
                      ? 'REOPEN'
                      : 'UPDATE',
              entity: 'Exam',
              entityId: id,
              previousData: { status: current.status },
              newData: { status: saved.status, reason },
              description: reason,
              performedBy: userId,
            },
            tx,
          );
          return this.serialize(
            await tx.exam.findUniqueOrThrow({ where: { id }, select: examSelect }),
          );
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException(
          'La evaluación cambió durante la operación. Vuelve a consultar.',
        );
      }
      throw error;
    }
  }

  private async validateScope(
    tx: Prisma.TransactionClient,
    dto: Pick<SaveExamDto, 'academicPeriodId' | 'subjectId' | 'cycles'>,
    examDate: Date,
  ) {
    const period = await tx.academicPeriod.findUnique({
      where: { id: dto.academicPeriodId },
      select: { status: true, startDate: true, endDate: true },
    });
    if (!period) {
      throw new NotFoundException('El periodo académico no existe.');
    }
    if (
      !['PLANNED', 'ACTIVE'].includes(period.status) ||
      examDate < period.startDate ||
      examDate > period.endDate
    ) {
      throw new ConflictException(
        'La fecha debe pertenecer a un periodo académico activo o planificado.',
      );
    }
    if (dto.subjectId != null) {
      const subject = await tx.subject.findUnique({
        where: { id: dto.subjectId },
        select: { isActive: true },
      });
      if (!subject?.isActive) {
        throw new BadRequestException('El curso seleccionado no está disponible.');
      }
    }
    const cycleIds = dto.cycles.map((cycle) => cycle.cycleId);
    if (new Set(cycleIds).size !== cycleIds.length) {
      throw new BadRequestException('No se permiten ciclos duplicados.');
    }
    if (!cycleIds.length) {
      return;
    }
    const groupIds = dto.cycles.flatMap((cycle) => cycle.groupIds);
    if (groupIds.length > 500 || new Set(groupIds).size !== groupIds.length) {
      throw new BadRequestException('Se permiten hasta 500 grupos distintos por evaluación.');
    }
    const cycles = await tx.cycle.findMany({
      where: {
        id: { in: cycleIds },
        academicPeriodId: dto.academicPeriodId,
        status: { in: ['PLANNED', 'ACTIVE'] },
        startDate: { lte: examDate },
        endDate: { gte: examDate },
      },
      select: { id: true },
    });
    if (cycles.length !== cycleIds.length) {
      throw new BadRequestException(
        'Uno o más ciclos no pertenecen al periodo o no están disponibles en la fecha.',
      );
    }
    const groups = groupIds.length
      ? await tx.cycleGroup.findMany({
          where: { id: { in: groupIds }, isActive: true },
          select: { id: true, cycleId: true },
        })
      : [];
    const groupCycles = new Map(groups.map((group) => [group.id, group.cycleId]));
    for (const cycle of dto.cycles) {
      if (cycle.allGroups === cycle.groupIds.length > 0) {
        throw new BadRequestException(
          'Selecciona el ciclo completo o sus grupos específicos, no ambos.',
        );
      }
      if (cycle.groupIds.some((groupId) => groupCycles.get(groupId) !== cycle.cycleId)) {
        throw new BadRequestException(
          'Un grupo no pertenece al ciclo seleccionado o está inactivo.',
        );
      }
    }
  }

  private parseFee(value: string) {
    if (typeof value !== 'string' || !/^\d{1,10}(\.\d{1,2})?$/.test(value)) {
      throw new BadRequestException('El costo de participación no es válido.');
    }
    return new Prisma.Decimal(value);
  }

  private snapshot(exam: ExamRecord) {
    return {
      academicPeriodId: exam.academicPeriodId,
      title: exam.title,
      examType: exam.examType,
      examDate: formatDateOnly(exam.examDate),
      status: exam.status,
      subjectId: exam.subjectId,
      totalQuestions: exam.totalQuestions,
      pointsPerCorrect: exam.pointsPerCorrect.toString(),
      pointsPerIncorrect: exam.pointsPerIncorrect.toString(),
      pointsPerBlank: exam.pointsPerBlank.toString(),
      defaultFee: exam.defaultFee.toFixed(2),
      externalFee: exam.externalFee.toFixed(2),
      allowsExternal: exam.allowsExternal,
      simulateAdmission: exam.simulateAdmission,
      observations: exam.observations,
      cycles: exam.cycles.map((cycle) => ({
        cycleId: cycle.cycleId,
        allGroups: cycle.allGroups,
        groupIds: cycle.groups.map((group) => group.cycleGroupId),
      })),
    };
  }

  private serialize(exam: ExamRecord) {
    return {
      ...exam,
      examDate: formatDateOnly(exam.examDate),
      defaultFee: exam.defaultFee.toFixed(2),
      externalFee: exam.externalFee.toFixed(2),
      pointsPerCorrect: exam.pointsPerCorrect.toString(),
      pointsPerIncorrect: exam.pointsPerIncorrect.toString(),
      pointsPerBlank: exam.pointsPerBlank.toString(),
    };
  }
}
