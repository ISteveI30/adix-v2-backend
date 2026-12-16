import { createGradeWorkbook, readGradeWorkbook } from './exam-excel.util';

const participants = [
  { code: 'ADX000001', name: 'Pérez, Juan' },
  { code: 'ADX000002', name: 'Quispe, Lucía' },
];

describe('Exam Excel template', () => {
  async function parse(values: unknown[][], examId = 1) {
    const workbook = createGradeWorkbook(1, participants);
    const sheet = workbook.getWorksheet('Calificaciones')!;
    values.forEach((row, index) => {
      row.forEach((value, column) => {
        sheet.getRow(index + 4).getCell(column + 1).value = value as import('exceljs').CellValue;
      });
    });
    return readGradeWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()), examId);
  }

  it('keeps empty answers pending', async () => {
    const result = await parse([]);
    expect(result).toEqual({ rows: [], errors: [], pending: 2 });
  });

  it('imports zero as an actual answer', async () => {
    const result = await parse([['ADX000001', 'Juan', 0, 0]]);
    expect(result.rows[0]).toEqual({
      row: 4,
      code: 'ADX000001',
      correctAnswers: 0,
      incorrectAnswers: 0,
    });
  });

  it('rejects another exam', async () => {
    await expect(parse([], 2)).rejects.toThrow('no corresponde');
  });

  it.each([
    [1, null],
    [-1, 2],
    [1.5, 2],
    [{ formula: '1+1', result: 2 }, 1],
  ])('rejects invalid responses %p %p', async (good, bad) => {
    const result = await parse([['ADX000001', 'Juan', good, bad]]);
    expect(result.errors).toHaveLength(1);
    expect(result.rows).toHaveLength(0);
  });

  it('detects duplicated codes', async () => {
    const result = await parse([
      ['ADX000001', 'Juan', 1, 2],
      ['ADX000001', 'Juan', 3, 4],
    ]);
    expect(result.errors).toHaveLength(1);
  });

  it('rejects invalid file content', async () => {
    await expect(readGradeWorkbook(Buffer.from('not Excel'), 1)).rejects.toThrow('Excel válido');
  });
});
