import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Workbook } from 'exceljs';
import { PrismaService } from '../../database/prisma.service';
import { GradeOperation, ExamGradeItemDto } from './dto/exam-grade.dto';
import { prepareExamGrade } from './exam-grade.util';
import { calculateExamScore } from './exam-score.util';
import { createGradeWorkbook, EXAM_EXCEL_LIMIT, readGradeWorkbook } from './exam-excel.util';

@Injectable()
export class ExamExcelService {
  constructor(private readonly prisma: PrismaService) {}

  async download(examId: number, page: number, results: boolean) {
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
      throw new BadRequestException('La página no es válida.');
    }
    const { exam, participants, total } = await this.prisma.$transaction(
      async (tx) => {
        const exam = await tx.exam.findUnique({
          where: { id: examId },
          select: { id: true, title: true, status: true },
        });
        if (!exam) throw new NotFoundException('La evaluación no existe.');
        if (exam.status === 'CANCELLED' || exam.status === 'PLANNED') {
          throw new ConflictException('La evaluación no está disponible para exportar.');
        }
        const where = { examId, status: { not: 'CANCELLED' as const } };
        const total = await tx.examParticipant.count({ where });
        const participants = await tx.examParticipant.findMany({
          where,
          skip: (page - 1) * EXAM_EXCEL_LIMIT,
          take: EXAM_EXCEL_LIMIT,
          orderBy: [
            { student: { lastNames: 'asc' } },
            { student: { firstNames: 'asc' } },
            { id: 'asc' },
          ],
          select: {
            id: true,
            status: true,
            correctAnswers: true,
            incorrectAnswers: true,
            blankAnswers: true,
            score: true,
            student: { select: { code: true, firstNames: true, lastNames: true } },
          },
        });
        return { exam, participants, total };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    if (!participants.length)
      throw new BadRequestException('No hay participantes para exportar en esta página.');
    const names = participants.map(({ student }) => ({
      code: student.code,
      name: `${student.lastNames}, ${student.firstNames}`,
    }));
    const workbook = results ? new Workbook() : createGradeWorkbook(exam.id, names);
    if (results) {
      const sheet = workbook.addWorksheet('Resultados', {
        views: [{ state: 'frozen', ySplit: 2 }],
      });
      sheet.addRow([exam.title]);
      sheet.addRow([
        'Código',
        'Apellidos y nombres',
        'Estado',
        'Buenas',
        'Malas',
        'Blancas',
        'Puntaje',
      ]);
      sheet.columns = [
        { width: 22 },
        { width: 50 },
        { width: 20 },
        { width: 12 },
        { width: 12 },
        { width: 12 },
        { width: 16 },
      ];
      sheet.getRow(2).font = { bold: true };
      participants.forEach((participant, index) => {
        sheet.addRow([
          names[index].code,
          names[index].name,
          participant.status === 'ABSENT'
            ? 'Ausente'
            : participant.score === null
              ? 'Pendiente'
              : 'Calificado',
          participant.correctAnswers,
          participant.incorrectAnswers,
          participant.blankAnswers,
          participant.score?.toNumber() ?? null,
        ]);
      });
      sheet.getColumn(7).numFmt = '0.0000';
    }
    return {
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
      totalPages: Math.ceil(total / EXAM_EXCEL_LIMIT),
    };
  }

  async preview(examId: number, buffer: Buffer) {
    const parsed = await readGradeWorkbook(buffer, examId);
    return this.prisma.$transaction(
      async (tx) => {
        const exam = await tx.exam.findUnique({
          where: { id: examId },
          select: {
            status: true,
            totalQuestions: true,
            pointsPerCorrect: true,
            pointsPerIncorrect: true,
            pointsPerBlank: true,
          },
        });
        if (!exam) throw new NotFoundException('La evaluación no existe.');
        if (exam.status !== 'COMPLETED')
          throw new ConflictException('La evaluación debe estar en calificación.');
        const participants = await tx.examParticipant.findMany({
          where: { examId, student: { code: { in: parsed.rows.map((row) => row.code) } } },
          select: {
            id: true,
            status: true,
            correctAnswers: true,
            incorrectAnswers: true,
            blankAnswers: true,
            score: true,
            student: { select: { code: true, firstNames: true, lastNames: true } },
          },
        });
        const byCode = new Map(
          participants.map((participant) => [participant.student.code, participant]),
        );
        const errors = [...parsed.errors];
        const items: ExamGradeItemDto[] = [];
        let requiresConfirmation = false;
        const preview = parsed.rows.flatMap((row) => {
          const participant = byCode.get(row.code);
          if (!participant) {
            errors.push({
              row: row.row,
              message: 'El participante no pertenece a esta evaluación.',
            });
            return [];
          }
          const item = {
            participantId: participant.id,
            operation: GradeOperation.GRADE,
            correctAnswers: row.correctAnswers,
            incorrectAnswers: row.incorrectAnswers,
          };
          try {
            const next = prepareExamGrade(exam, participant, item, true);
            const calculated =
              next ?? calculateExamScore(exam, row.correctAnswers, row.incorrectAnswers);
            if (next) {
              items.push(item);
              if (participant.status !== 'REGISTERED' || participant.score !== null)
                requiresConfirmation = true;
            }
            return [
              {
                row: row.row,
                code: row.code,
                name: `${participant.student.lastNames}, ${participant.student.firstNames}`,
                ...item,
                blankAnswers: calculated.blankAnswers,
                score: calculated.score?.toString() ?? null,
                changed: next !== null,
              },
            ];
          } catch (error) {
            if (!(error instanceof HttpException)) throw error;
            errors.push({ row: row.row, message: error.message });
            return [];
          }
        });
        errors.sort((a, b) => a.row - b.row);
        return {
          preview,
          errors,
          requiresConfirmation,
          pending: parsed.pending,
          canConfirm: errors.length === 0 && items.length > 0,
          payload: errors.length === 0 && items.length > 0 ? { items } : null,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
}
