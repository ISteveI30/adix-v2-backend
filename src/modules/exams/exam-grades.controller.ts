import { Body, Controller, Param, ParseIntPipe, Put } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';
import { SaveExamGradesDto } from './dto/exam-grade.dto';
import { ExamGradesService } from './exam-grades.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('exams/:examId/grades')
export class ExamGradesController {
  constructor(private readonly grades: ExamGradesService) {}

  @Put()
  save(
    @Param('examId', ParseIntPipe) examId: number,
    @Body() dto: SaveExamGradesDto,
    @CurrentUser() user: User,
  ) {
    return this.grades.save(examId, dto, user.userId);
  }
}
