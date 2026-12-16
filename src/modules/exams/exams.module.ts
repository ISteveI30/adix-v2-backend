import { Module } from '@nestjs/common';
import { ExamHistoryController } from './exam-history.controller';
import { ExamHistoryService } from './exam-history.service';
import { ReferenceVacanciesController } from './reference-vacancies.controller';
import { ReferenceVacanciesService } from './reference-vacancies.service';
import { ExamResultsController } from './exam-results.controller';
import { ExamResultsService } from './exam-results.service';
import { ExamExcelController } from './exam-excel.controller';
import { ExamExcelService } from './exam-excel.service';
import { ExamGradesController } from './exam-grades.controller';
import { ExamGradesService } from './exam-grades.service';
import { StudentsModule } from '../students/students.module';
import { ExamParticipantsService } from './exam-participants.service';
import { ExamParticipantsController } from './exam-participants.controller';
import { ExamsController } from './exams.controller';
import { ExamsService } from './exams.service';
import { SubjectsController } from './subjects.controller';
import { SubjectsService } from './subjects.service';

@Module({
  imports: [StudentsModule],
  controllers: [
    ExamHistoryController,
    ReferenceVacanciesController,
    ExamResultsController,
    ExamExcelController,
    ExamGradesController,
    SubjectsController,
    ExamParticipantsController,
    ExamsController,
  ],
  providers: [
    ExamHistoryService,
    ReferenceVacanciesService,
    ExamResultsService,
    ExamExcelService,
    ExamGradesService,
    SubjectsService,
    ExamsService,
    ExamParticipantsService,
  ],
})
export class ExamsModule {}
