import { Controller, Get, Query } from '@nestjs/common';
import { PerformanceReportDto, PerformanceRiskDto } from './dto/performance-report.dto';
import { PerformanceReportsService } from './performance-reports.service';

@Controller('reports/performance')
export class PerformanceReportsController {
  constructor(private readonly service: PerformanceReportsService) {}

  @Get('overview')
  getOverview(@Query() dto: PerformanceReportDto) {
    return this.service.getOverview(dto);
  }

  @Get('risk')
  getRisk(@Query() dto: PerformanceRiskDto) {
    return this.service.getRisk(dto);
  }
}
