import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { QueryExamHistoryDto } from './dto/exam-history.dto';
import { ExamHistoryService } from './exam-history.service';

@Controller('exams/students')
export class ExamHistoryController {
  constructor(private readonly history: ExamHistoryService) {}

  @Get(':studentId/history')
  findHistory(
    @Param('studentId', ParseIntPipe) studentId: number,
    @Query() dto: QueryExamHistoryDto,
  ) {
    return this.history.findHistory(studentId, dto);
  }
}
