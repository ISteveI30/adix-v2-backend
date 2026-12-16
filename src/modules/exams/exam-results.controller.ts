import { Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';
import { QueryExamResultsDto, SaveExamVacanciesDto } from './dto/exam-results.dto';
import { ExamResultsService } from './exam-results.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('exams/:examId')
export class ExamResultsController {
  constructor(private readonly results: ExamResultsService) {}

  @Get('results')
  findResults(@Param('examId', ParseIntPipe) examId: number, @Query() dto: QueryExamResultsDto) {
    return this.results.findResults(examId, dto);
  }

  @Get('vacancies')
  findVacancies(@Param('examId', ParseIntPipe) examId: number) {
    return this.results.findVacancies(examId);
  }

  @Put('vacancies')
  saveVacancies(
    @Param('examId', ParseIntPipe) examId: number,
    @Body() dto: SaveExamVacanciesDto,
    @CurrentUser() user: User,
  ) {
    return this.results.saveVacancies(examId, dto, user.userId);
  }
}
