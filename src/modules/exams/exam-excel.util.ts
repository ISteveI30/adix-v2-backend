import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { Readable } from 'node:stream';

export const EXAM_EXCEL_LIMIT = 500;
export const EXAM_EXCEL_FILE_LIMIT = 1024 * 1024;
const TEMPLATE = 'ADIX_CALIFICACIONES_V1';
const HEADERS = ['Código', 'Apellidos y nombres', 'Buenas', 'Malas'];

type TemplateParticipant = { code: string; name: string };

export function createGradeWorkbook(examId: number, participants: TemplateParticipant[]) {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Calificaciones', {
    views: [{ state: 'frozen', ySplit: 3 }],
  });
  sheet.addRow([TEMPLATE, examId]);
  sheet.addRow(['Completar únicamente Buenas y Malas. Dejar ambas vacías si está pendiente.']);
  sheet.mergeCells('A2:D2');
  sheet.addRow(HEADERS);
  sheet.columns = [{ width: 26 }, { width: 50 }, { width: 15 }, { width: 15 }];
  sheet.getRow(3).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
  for (const participant of participants) {
    const row = sheet.addRow([participant.code, participant.name, null, null]);
    row.getCell(1).numFmt = '@';
    for (const column of [3, 4]) {
      row.getCell(column).numFmt = '0';
    }
  }
  return workbook;
}

function readAnswer(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d{1,10}$/.test(value.trim())) {
    return Number(value.trim());
  }
  return null;
}

function isBlank(value: unknown) {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

export async function readGradeWorkbook(buffer: Buffer, examId: number) {
  if (!buffer.length || buffer.length > EXAM_EXCEL_FILE_LIMIT) {
    throw new BadRequestException('El archivo debe pesar como máximo 1 MB.');
  }
  const workbook = new Workbook();
  try {
    await workbook.xlsx.read(Readable.from([buffer]));
  } catch {
    throw new BadRequestException('El archivo no es un Excel válido.');
  }
  const sheet = workbook.getWorksheet('Calificaciones');
  if (!sheet || sheet.getCell('A1').value !== TEMPLATE || sheet.getCell('B1').value !== examId) {
    throw new BadRequestException('La plantilla no corresponde a esta evaluación.');
  }
  if (HEADERS.some((header, index) => sheet.getRow(3).getCell(index + 1).value !== header)) {
    throw new BadRequestException('Las columnas de la plantilla fueron modificadas.');
  }
  if (sheet.rowCount > EXAM_EXCEL_LIMIT + 3 || sheet.columnCount > 4) {
    throw new BadRequestException('La plantilla admite hasta 500 participantes y cuatro columnas.');
  }
  const rows: { row: number; code: string; correctAnswers: number; incorrectAnswers: number }[] =
    [];
  const errors: { row: number; message: string }[] = [];
  const seen = new Set<string>();
  let pending = 0;
  for (let number = 4; number <= sheet.rowCount; number++) {
    const row = sheet.getRow(number);
    const codeValue = row.getCell(1).value;
    const good = row.getCell(3).value;
    const bad = row.getCell(4).value;
    if (isBlank(good) && isBlank(bad)) {
      if (!isBlank(codeValue)) pending++;
      continue;
    }
    const code = typeof codeValue === 'string' ? codeValue.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{1,20}$/.test(code)) {
      errors.push({ row: number, message: 'El código del participante no es válido.' });
      continue;
    }
    if (seen.has(code)) {
      errors.push({ row: number, message: 'Código repetido en el archivo.' });
      continue;
    }
    seen.add(code);
    const correctAnswers = readAnswer(good);
    const incorrectAnswers = readAnswer(bad);
    if (correctAnswers === null || incorrectAnswers === null) {
      errors.push({ row: number, message: 'Buenas y malas deben ser enteros no negativos.' });
      continue;
    }
    rows.push({ row: number, code, correctAnswers, incorrectAnswers });
  }
  return { rows, errors, pending };
}
