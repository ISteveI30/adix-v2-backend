import {
  BadRequestException,
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ExamExcelService } from './exam-excel.service';
import { EXAM_EXCEL_FILE_LIMIT } from './exam-excel.util';

@Controller('exams/:examId/grades')
export class ExamExcelController {
  constructor(private readonly excel: ExamExcelService) {}

  @Get('template')
  async template(
    @Param('examId', ParseIntPipe) examId: number,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
  ) {
    const { buffer } = await this.excel.download(examId, page, false);
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="calificaciones-${examId}-${page}.xlsx"`,
    });
  }

  @Get('export')
  async export(
    @Param('examId', ParseIntPipe) examId: number,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
  ) {
    const { buffer } = await this.excel.download(examId, page, true);
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="resultados-${examId}-${page}.xlsx"`,
    });
  }

  @Post('preview')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: EXAM_EXCEL_FILE_LIMIT, files: 1, fields: 1, fieldSize: 4000 },
    }),
  )
  preview(
    @Param('examId', ParseIntPipe) examId: number,
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
  ) {
    if (!file?.buffer || !file.originalname.toLowerCase().endsWith('.xlsx')) {
      throw new BadRequestException('Selecciona una plantilla Excel .xlsx.');
    }
    return this.excel.preview(examId, file.buffer);
  }
}
