import { Controller, Get, Query } from '@nestjs/common';
import { AcademicReportDto } from './dto/academic-report.dto';
import { AcademicReportsService } from './academic-reports.service';

@Controller('reports/academic')
export class AcademicReportsController {
  constructor(private readonly service: AcademicReportsService) {}

  @Get('overview')
  getOverview(@Query() dto: AcademicReportDto) {
    return this.service.getOverview(dto);
  }
}
