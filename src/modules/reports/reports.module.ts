import { Module } from '@nestjs/common';
import { AcademicReportsController } from './academic-reports.controller';
import { AcademicReportsService } from './academic-reports.service';
import { FinancialReportsController } from './financial-reports.controller';
import { FinancialReportsService } from './financial-reports.service';

import { AttendanceReportsController } from './attendance-reports.controller';
import { AttendanceReportsService } from './attendance-reports.service';

import { PerformanceReportsController } from './performance-reports.controller';
import { PerformanceReportsService } from './performance-reports.service';

@Module({
  controllers: [
    AcademicReportsController,
    FinancialReportsController,
    AttendanceReportsController,
    PerformanceReportsController,
  ],
  providers: [
    AcademicReportsService,
    FinancialReportsService,
    AttendanceReportsService,
    PerformanceReportsService,
  ],
})
export class ReportsModule {}
